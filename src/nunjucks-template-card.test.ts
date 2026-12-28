import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REGISTRY_UPDATED } from 'ha-nunjucks';

import { NunjucksTemplateCard } from './nunjucks-template-card';

const TYPE = 'custom:nunjucks-template-card';

type Dict = Record<string, unknown>;
type Internals = {
  _config: unknown;
  _helpers: unknown;
  _helpersLoading?: Promise<void>;
  _evaluateTemplate: (template: string) => unknown;
  _asStyleRecord: (value: unknown) => Record<string, string> | undefined;
  _resolveEntities: (hass: unknown) => string[];
  _waitForCardHelpers: (timeoutMs: number) => Promise<() => Promise<unknown>>;
  loadCardHelpers: () => Promise<void>;
  getLovelacePanel: () => unknown;
  shouldUpdate: (props: Map<string, unknown>) => boolean;
  render: () => unknown;
};

const baseStates: Dict = {
  'sun.sun': { state: 'above_horizon', attributes: { elevation: 12 } },
  'light.kitchen': { state: 'on', attributes: {} },
  'light.bedroom': { state: 'off', attributes: {} },
};

const makeHass = (states: Dict = baseStates): never => ({ states, user: { name: 'Dev' } }) as never;

/** A card with stubbed helpers, configured through setConfig. */
const setup = (config: Dict, options: { states?: Dict; dashboard?: unknown } = {}) => {
  const card = new NunjucksTemplateCard();
  const internals = card as unknown as Internals;
  vi.spyOn(internals, 'loadCardHelpers').mockResolvedValue(undefined);
  if (options.dashboard) {
    vi.spyOn(internals, 'getLovelacePanel').mockReturnValue({ lovelace: { config: options.dashboard } });
  }
  const create = vi.fn((_config: unknown): HTMLElement => document.createElement('div'));
  internals._helpers = { createCardElement: create, createRowElement: create, createHuiElement: create };
  card.setConfig({ type: TYPE, entities: ['sun.sun'], ...config } as never);
  card.hass = makeHass(options.states);
  const lastConfig = () => create.mock.calls.at(-1)?.[0] as Dict;
  const render = () => {
    internals.render();
    return lastConfig();
  };
  const changedFrom = (states: Dict) => internals.shouldUpdate(new Map([['hass', { states }]]));
  return { card, internals, create, render, lastConfig, changedFrom };
};

const cardWith = (options: Dict): Dict => ({ card: { type: 'entities', ...options } });

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (window as { loadCardHelpers?: unknown }).loadCardHelpers;
  window.history.pushState(null, '', '/');
});

describe('setConfig', () => {
  it('throws for invalid config shapes', () => {
    const card = new NunjucksTemplateCard();
    expect(() => card.setConfig(undefined as never)).toThrow('Invalid configuration');
    expect(() => card.setConfig({ type: 'x', entities: [] } as never)).toThrow('No card or row or element defined');
    expect(() => card.setConfig({ type: 'x', entities: [], card: {} } as never)).toThrow('No card type defined');
    expect(() => card.setConfig({ type: 'x', card: { type: 'entities' } } as never)).toThrow('No entities defined');
    expect(() => card.setConfig({ type: 'x', entities: 5, card: { type: 'entities' } } as never)).toThrow(
      'entities must be a list',
    );
  });
});

describe('card helpers', () => {
  let internals: Internals;
  beforeEach(() => {
    vi.useFakeTimers();
    internals = new NunjucksTemplateCard() as unknown as Internals;
  });

  it('waits for the loader to appear', async () => {
    const waiting = internals._waitForCardHelpers(1_000);
    setTimeout(() => {
      (window as { loadCardHelpers?: unknown }).loadCardHelpers = async () => ({});
    }, 150);
    await vi.advanceTimersByTimeAsync(200);
    expect(typeof (await waiting)).toBe('function');
  });

  it('rejects when the loader never appears', async () => {
    const rejected = expect(internals._waitForCardHelpers(250)).rejects.toThrow('was not available in time');
    await vi.advanceTimersByTimeAsync(400);
    await rejected;
  });

  it('stores the helpers once loaded', async () => {
    const helpers = {};
    (window as { loadCardHelpers?: unknown }).loadCardHelpers = async () => helpers;
    const loading = internals.loadCardHelpers();
    await vi.runAllTimersAsync();
    await loading;
    expect(internals._helpers).toBe(helpers);
  });

  it('logs a loader that never settles', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    (window as { loadCardHelpers?: unknown }).loadCardHelpers = () => new Promise(() => undefined);
    const loading = internals.loadCardHelpers();
    await vi.advanceTimersByTimeAsync(10_100);
    await loading;
    expect(internals._helpers).toBeUndefined();
    expect(errorSpy).toHaveBeenCalled();
  });
});

describe('templates', () => {
  const evaluate = (template: string, config: Dict = {}) =>
    setup({ ...cardWith({}), ...config }).internals._evaluateTemplate(template);

  it('renders Home Assistant functions, hass and embedded templates', () => {
    expect(evaluate("{{ states('sun.sun') }}")).toBe('above_horizon');
    expect(evaluate("{{ 'On' if is_state('light.kitchen', 'on') else 'Off' }}")).toBe('On');
    expect(evaluate("{{ state_attr('sun.sun', 'elevation') }}")).toBe('12');
    expect(evaluate('{{ hass.user.name }}')).toBe('Dev');
    expect(evaluate("sensor.{{ states('sun.sun') }}_{{ 1 + 1 }}")).toBe('sensor.above_horizon_2');
    expect(evaluate('{% if true %}yes{% endif %}')).toBe('yes');
  });

  it('returns booleans for true and false, and leaves other text alone', () => {
    expect(evaluate("{{ is_state('light.kitchen', 'on') }}")).toBe(true);
    expect(evaluate('plain')).toBe('plain');
    expect(evaluate('${states}')).toBe('${states}');
  });

  it('passes `$! ` values through without the prefix, in options and variables', () => {
    const { render } = setup({
      variables: { RAW: '$! {{ inner }}' },
      ...cardWith({ literal: '$! {{ inner }}', viaVariable: '{{ RAW }}', other: 'a $! {{ 1 }}' }),
    });
    expect(render()).toEqual({
      type: 'entities',
      literal: '{{ inner }}',
      viaVariable: '{{ inner }}',
      other: 'a $! 1',
    });
  });

  it('evaluates nested options without mutating the stored config', () => {
    const source = { type: 'entities', nested: { list: ['{{ 1 + 1 }}', 1, null] } };
    const { render } = setup({ card: source });
    expect(render()).toEqual({ type: 'entities', nested: { list: ['2', 1, null] } });
    expect(source.nested.list[0]).toBe('{{ 1 + 1 }}');
  });

  it('leaves a nested nunjucks-template-card for the inner card to evaluate', () => {
    const inner = { type: TYPE, entities: ['sun.sun'], card: { type: 'markdown', content: '{{ X }}' } };
    const { render } = setup({ variables: { X: 'outer' }, card: { type: 'stack', title: '{{ X }}', cards: [inner] } });
    expect(render()).toEqual({ type: 'stack', title: 'outer', cards: [inner] });
  });

  it('logs a failing template and keeps rendering with null', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { render } = setup({
      variables: { BROKEN: '{{ nope() }}' },
      ...cardWith({
        title: '{{ missing() }}',
        broken: "{{ 'fallback' if BROKEN == null else BROKEN }}",
        ok: '{{ 1 }}',
      }),
    });
    expect(render()).toEqual({ type: 'entities', title: null, broken: 'fallback', ok: '1' });
    expect(errorSpy).toHaveBeenCalledWith(
      'Failed to evaluate template',
      expect.objectContaining({ template: '{{ missing() }}' }),
    );
    expect(errorSpy).toHaveBeenCalledWith(
      'Failed to evaluate template',
      expect.objectContaining({ variableName: 'BROKEN' }),
    );
  });

  it('exposes `config`, and `output` built so far', () => {
    const { render } = setup({
      custom_option: 'top',
      ...cardWith({
        entities: ['sun.sun', 'light.{{ "kitchen" }}'],
        title: '{{ output.entities | length }} {{ output.entities[1] }}',
        name: '{{ config.card.type }} {{ config.custom_option }}',
      }),
    });
    expect(render()).toMatchObject({ title: '2 light.kitchen', name: 'entities top' });
  });

  it('does not leak a previous `output` into the watched entities', () => {
    const { internals, card, render } = setup({
      entities: ["{{ 'sensor.stale' if output else 'sun.sun' }}"],
      ...cardWith({}),
    });
    render();
    expect(internals._resolveEntities(card.hass)).toEqual(['sun.sun']);
  });
});

describe('variables', () => {
  it('supports lists and objects, each using earlier ones', () => {
    const list = setup({
      variables: ["{{ states('sun.sun') }}", '{{ vars[0] }}!'],
      ...cardWith({ t: '{{ vars[1] }}' }),
    });
    expect(list.render().t).toBe('above_horizon!');

    const named = setup({
      variables: { A: 'a', B: '{{ A }}b', 'my-var': 'dashed', LIMIT: 5 },
      ...cardWith({ t: "{{ B }} {{ vars.A }} {{ vars['my-var'] }} {{ LIMIT + 1 }}" }),
    });
    expect(named.render().t).toBe('ab a dashed 6');
  });

  it('evaluates variables against each new hass, and static ones only once', () => {
    const { card, render } = setup({
      staticVariables: { S: "{{ states('sun.sun') }}", SHADOWED: 'static' },
      variables: { V: "{{ states('sun.sun') }}", FROM: '{{ S }}+', SHADOWED: 'regular' },
      ...cardWith({ t: '{{ S }}/{{ V }}/{{ FROM }}/{{ SHADOWED }}/{{ svars.SHADOWED }}' }),
    });
    expect(render().t).toBe('above_horizon/above_horizon/above_horizon+/regular/static');
    card.hass = makeHass({ 'sun.sun': { state: 'below' } });
    expect(render().t).toBe('above_horizon/below/above_horizon+/regular/static');
  });
});

describe('dashboard and view settings (#171)', () => {
  const dashboard = {
    nunjucks_template_card_vars: { HOME: 'home', WHERE: 'dashboard' },
    nunjucks_template_card_entities: ['sun.sun'],
    views: [
      { nunjucks_template_card_vars: { WHERE: 'overview' } },
      {
        path: 'kitchen',
        nunjucks_template_card_vars: { WHERE: 'kitchen', ROOM: '{{ HOME }}/kitchen' },
        nunjucks_template_card_staticVars: { S: 'static' },
        nunjucks_template_card_entities: ['light.kitchen'],
      },
    ],
  };
  const at = (url: string, config: Dict) => {
    window.history.pushState(null, '', url);
    return setup({ entities: undefined, ...config }, { dashboard });
  };

  it('loads dashboard, then view, then card variables', () => {
    const config = {
      variables: { MINE: '{{ ROOM }}/card' },
      ...cardWith({ t: '{{ WHERE }} {{ MINE }} {{ svars.S }}' }),
    };
    expect(at('/dash/kitchen', config).render().t).toBe('kitchen home/kitchen/card static');
    expect(at('/dash/kitchen', { variables: { WHERE: 'card' }, ...cardWith({ t: '{{ WHERE }}' }) }).render().t).toBe(
      'card',
    );
  });

  it('puts dashboard list variables first', () => {
    const { render } = setup(
      { variables: ['card'], ...cardWith({ t: '{{ vars[0] }}-{{ vars[1] }}' }) },
      { dashboard: { nunjucks_template_card_vars: ['dash'] } },
    );
    expect(render().t).toBe('dash-card');
  });

  it('finds the view by path, index, or first when the URL has none', () => {
    const config = cardWith({ t: '{{ WHERE }}' });
    expect(at('/dash/1', config).render().t).toBe('kitchen');
    expect(at('/dash', config).render().t).toBe('overview');
    expect(at('/dash/unknown', config).render().t).toBe('dashboard');
  });

  it('watches dashboard and view entities', () => {
    const { changedFrom } = at('/dash/kitchen', cardWith({}));
    expect(changedFrom({ ...baseStates, 'sun.sun': { state: 'x' } })).toBe(true);
    expect(changedFrom({ ...baseStates, 'light.kitchen': { state: 'x' } })).toBe(true);
    expect(changedFrom({ ...baseStates, 'light.bedroom': { state: 'x' } })).toBe(false);
  });
});

describe('shouldUpdate', () => {
  it('keeps reactive properties instead of shadowing them with class fields', () => {
    const card = new NunjucksTemplateCard();
    expect(Object.prototype.hasOwnProperty.call(card, '_config')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(card, '_helpers')).toBe(false);
  });

  it('renders for new helpers or config alongside an unchanged hass (#201)', () => {
    const { internals } = setup(cardWith({}));
    const hass = { states: baseStates };
    expect(internals.shouldUpdate(new Map([['hass', hass]]))).toBe(false);
    expect(internals.shouldUpdate(new Map<string, unknown>([['hass', hass], ['_helpers', undefined]]))).toBe(true); // prettier-ignore
    expect(internals.shouldUpdate(new Map<string, unknown>([['hass', hass], ['_config', undefined]]))).toBe(true); // prettier-ignore
  });

  it('notices a templated entity id that changes', () => {
    const states = { ...baseStates, 'sensor.target': { state: 'light.kitchen' } };
    const { changedFrom } = setup(
      { variables: { T: "{{ states('sensor.target') }}" }, entities: ['{{ T }}'], ...cardWith({}) },
      { states },
    );
    expect(changedFrom({ ...states })).toBe(false);
    expect(changedFrom({ ...states, 'sensor.target': { state: 'light.bedroom' } })).toBe(true);
  });

  it('accepts one template that renders several ids', () => {
    const { internals, card } = setup({
      entities: "{{ ['sun.sun', 'light.kitchen'] | join(', ') }}",
      ...cardWith({}),
    });
    expect(internals._resolveEntities(card.hass)).toEqual(['sun.sun', 'light.kitchen']);
  });

  it('expands `*` wildcards, including ones produced by templates (#95)', () => {
    const { internals, card, changedFrom } = setup({ entities: ["{{ 'light' }}.*room"], ...cardWith({}) });
    expect(internals._resolveEntities(card.hass)).toEqual(['light.bedroom']);
    expect(changedFrom({ ...baseStates, 'light.bedroom': { state: 'x' } })).toBe(true);
    expect(changedFrom({ ...baseStates, 'light.kitchen': { state: 'x' } })).toBe(false);
    expect(changedFrom({ ...baseStates, 'light.bathroom': { state: 'x' } })).toBe(true);
  });

  it('ignores a watched entity template that fails', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { changedFrom } = setup({ entities: ['{{ missing() }}', 'sun.sun'], ...cardWith({}) });
    expect(changedFrom(baseStates)).toBe(false);
  });

  it('updates for special entities', () => {
    const { internals } = setup({ entities: ['_resize'], ...cardWith({}) });
    expect(internals.shouldUpdate(new Map([['_resize', true]]))).toBe(true);
    expect(internals.shouldUpdate(new Map([['_energy', true]]))).toBe(false);
  });
});

describe('inner element', () => {
  it('uses the helper for a card, row or element', () => {
    for (const [key, helper] of Object.entries({
      card: 'createCardElement',
      row: 'createRowElement',
      element: 'createHuiElement',
    })) {
      const { internals } = setup({ [key]: { type: 'x' } });
      const helpers: Record<string, ReturnType<typeof vi.fn>> = {};
      for (const name of ['createCardElement', 'createRowElement', 'createHuiElement']) {
        helpers[name] = vi.fn(() => document.createElement('div'));
      }
      internals._helpers = helpers;
      internals.render();
      for (const name of Object.keys(helpers)) {
        expect(helpers[name]).toHaveBeenCalledTimes(name === helper ? 1 : 0);
      }
    }
  });

  it('is reused while the evaluated config is unchanged, and recreated when it changes', async () => {
    const { card, create } = setup(cardWith({ title: "{{ states('sun.sun') }}" }));
    document.body.appendChild(card);
    await card.updateComplete;
    const inner = () => card.shadowRoot?.querySelector('#card > *') as HTMLElement & { hass?: unknown };
    const first = inner();
    expect(first).not.toBeNull();

    card.hass = makeHass({ ...baseStates, 'sun.sun': { state: 'above_horizon' } });
    await card.updateComplete;
    expect(create).toHaveBeenCalledTimes(1);
    expect(inner()).toBe(first);
    expect(first.hass).toBe(card.hass);

    card.hass = makeHass({ ...baseStates, 'sun.sun': { state: 'below' } });
    await card.updateComplete;
    expect(create).toHaveBeenCalledTimes(2);
    expect(inner()).not.toBe(first);
    card.remove();
  });

  it('receives every hass, even when no watched entity changed', async () => {
    const { card, create } = setup(cardWith({}));
    document.body.appendChild(card);
    await card.updateComplete;
    card.hass = makeHass({ ...baseStates });
    expect(create.mock.results[0].value.hass).toBe(card.hass);
    card.remove();
  });

  it('is recreated when a placeholder fires ll-rebuild', async () => {
    const { card, create } = setup(cardWith({}));
    document.body.appendChild(card);
    await card.updateComplete;
    create.mock.results[0].value.dispatchEvent(new Event('ll-rebuild', { bubbles: true }));
    await card.updateComplete;
    expect(create).toHaveBeenCalledTimes(2);
    expect(card.shadowRoot?.querySelector('#card > *')).toBe(create.mock.results[1].value);
    card.remove();
  });

  it('stringifies style values and ignores nullish ones', () => {
    const { internals } = setup(cardWith({}));
    expect(internals._asStyleRecord({ '--x': 10, '--y': true, '--z': null })).toEqual({ '--x': '10', '--y': 'true' });
    expect(internals._asStyleRecord([])).toBeUndefined();
  });

  it('applies templated styles to the wrapper and the element', () => {
    const { card, create, render } = setup({
      element: { type: 'icon', style: { color: "{{ 'red' }}" } },
      style: { top: '{{ 40 + 7 }}%' },
    });
    render();
    expect(card.style.top).toBe('47%');
    expect(create.mock.results[0].value.style.color).toBe('red');
  });
});

describe('special entity subscriptions', () => {
  it('rebuilds variables when an energy collection updates, and unsubscribes on disconnect', async () => {
    const unsubscribe = vi.fn();
    let notify: (data: Dict) => void = () => undefined;
    const collection: Dict = {
      start: 'old',
      subscribe: (cb: (data: Dict) => void) => {
        notify = cb;
        return unsubscribe;
      },
    };
    const { card, lastConfig } = setup({
      entities: ['_energy_x'],
      ...cardWith({ t: '{{ hass.connection._energy_x.start }}' }),
    });
    card.hass = { ...(makeHass() as object), connection: { _energy_x: collection } } as never;
    document.body.appendChild(card);
    await card.updateComplete;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(lastConfig().t).toBe('old');

    notify({ start: 'new' });
    await card.updateComplete;
    expect(lastConfig().t).toBe('new');

    card.remove();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
});

describe('ha-nunjucks registries', () => {
  it('evaluates templates and static variables again when a registry arrives', async () => {
    const { card, create, lastConfig } = setup({
      staticVariables: { S: "{{ label_name('fav') }}" },
      ...cardWith({ live: "[{{ label_name('fav') }}]", fixed: '[{{ S }}]' }),
    });
    const registries = (window as unknown as { haNunjucks: { labelRegistry: unknown } }).haNunjucks;
    registries.labelRegistry = { initialized: true, labelId: {}, name2LabelId: {} };
    document.body.appendChild(card);
    await card.updateComplete;
    expect(lastConfig()).toMatchObject({ live: '[]', fixed: '[]' });

    registries.labelRegistry = { initialized: true, labelId: { fav: { name: 'Favourite' } }, name2LabelId: {} };
    window.dispatchEvent(new Event(REGISTRY_UPDATED));
    await card.updateComplete;
    expect(lastConfig()).toMatchObject({ live: '[Favourite]', fixed: '[Favourite]' });

    window.dispatchEvent(new Event(REGISTRY_UPDATED));
    await card.updateComplete;
    expect(create).toHaveBeenCalledTimes(2);
    card.remove();
  });
});

describe('card size before the first render (#45)', () => {
  const sized = (config: unknown) =>
    Object.assign(document.createElement('div'), { getCardSize: () => Number((config as Dict).rows) });

  it('measures the evaluated inner card, which the first render reuses', async () => {
    const { card, create, render } = setup(cardWith({ rows: '{{ 4 + 3 }}' }));
    create.mockImplementation(sized);
    await expect(card.getCardSize()).resolves.toBe(7);
    render();
    expect(create).toHaveBeenCalledOnce();
  });

  it('waits for the helpers, and reports 1 when they never load', async () => {
    const { card, internals } = setup(cardWith({ rows: 5 }));
    internals._helpers = undefined;
    internals._helpersLoading = Promise.resolve();
    await expect(card.getCardSize()).resolves.toBe(1);

    internals._helpersLoading = Promise.resolve().then(() => {
      internals._helpers = { createCardElement: sized };
    });
    await expect(card.getCardSize()).resolves.toBe(5);
  });

  it('reports 1 for rows and elements', () => {
    expect(setup({ row: { type: 'section' } }).card.getCardSize()).toBe(1);
  });
});

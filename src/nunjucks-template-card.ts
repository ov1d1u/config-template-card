import { LitElement, css, html, type TemplateResult, type PropertyValues } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { computeCardSize } from 'custom-card-helpers';
import type { HomeAssistant, LovelaceCard } from 'custom-card-helpers';
import { REGISTRY_UPDATED, hasTemplate, renderTemplate } from 'ha-nunjucks';

import type {
  CardHelpers,
  ConfigObject,
  NunjucksTemplateConfig,
  CreatedElement,
  EvalContext,
  EvalVars,
  LovelacePanelWithVars,
  LovelaceViewWithVars,
  SharedTemplateConfig,
  StaticVars,
  TemplateVars,
  WindowWithCardHelpers,
  Connection,
} from './types';
import { CARD_VERSION } from './const';
import { expandWildcards } from './wildcard';

const NESTED_CARD_TYPE = 'custom:nunjucks-template-card';
/** A value starting with this prefix is passed through as text, with the prefix removed (from #159). */
const LITERAL_PREFIX = '$! ';

/* eslint no-console: 0 */
console.info(
  `%c  NUNJUCKS-TEMPLATE-CARD  \n%c  Version ${CARD_VERSION}         `,
  'color: orange; font-weight: bold; background: black',
  'color: white; font-weight: bold; background: dimgray',
);

@customElement('nunjucks-template-card')
export class NunjucksTemplateCard extends LitElement {
  private static readonly _HELPERS_TIMEOUT_MS = 10000;

  // Let the inner card fill the height a stack, grid or sections layout gives this card (#158).
  // Where the host has no fixed height (rows, picture elements), this resolves to the content height.
  static styles = css`
    #card {
      height: 100%;
    }
  `;
  private _hass?: HomeAssistant;

  @property({ attribute: false })
  public set hass(value: HomeAssistant | undefined) {
    const oldValue = this._hass;
    this._hass = value;
    this.requestUpdate('hass', oldValue);
    const element = this.shadowRoot?.querySelector('#card > *') as LovelaceCard | null | undefined;
    if (element) element.hass = value;
  }

  public get hass(): HomeAssistant | undefined {
    return this._hass;
  }

  @state() private _config?: NunjucksTemplateConfig;
  @state() private _helpers?: CardHelpers;
  private _initialized = false;
  private _contextCache?: EvalContext;
  private _statics?: StaticVars;
  /**
   * The inner element is reused across renders and only recreated when its evaluated config changes.
   * Recreating it on every entity update leaked the whole child tree whenever a child failed to
   * clean up after itself.
   */
  private _element?: CreatedElement;
  private _elementConfigKey?: string;
  /** Settles once `loadCardHelpers` has finished, whether or not it found the helpers. */
  private _helpersLoading?: Promise<void>;
  private _updateTimer?: number;
  private _specialEntities = new Map<string, () => void>();

  private _handleResize = () => {
    if (this._updateTimer) window.clearTimeout(this._updateTimer);
    this._updateTimer = window.setTimeout(() => {
      requestAnimationFrame(() => {
        this._contextCache = undefined;
        this.requestUpdate('_resize', true);
      });
    }, 500);
  };

  public setConfig(config: NunjucksTemplateConfig): void {
    if (!config) {
      throw new Error('Invalid configuration');
    }

    if (!config.card && !config.row && !config.element) {
      throw new Error('No card or row or element defined');
    }

    if (config.card && !config.card.type) {
      throw new Error('No card type defined');
    }

    if (config.card && config.card.type === 'picture-elements') {
      console.warn(
        'WARNING: nunjucks-template-card should not be used with the picture-elements card itself. Instead use it as one of the elements. Check the README for details',
      );
    }

    if (config.element && !config.element.type) {
      throw new Error('No element type defined');
    }

    if (!config.entities && this.getLovelaceEntities().length === 0) {
      throw new Error('No entities defined');
    }

    if (config.entities !== undefined && !Array.isArray(config.entities) && typeof config.entities !== 'string') {
      throw new Error('entities must be a list of entity ids or a template that returns one');
    }

    this._config = config;
    this._contextCache = undefined;
    this._statics = undefined;
    this._element = undefined;
    this._elementConfigKey = undefined;

    this._helpersLoading = this.loadCardHelpers();
  }

  private getLovelacePanel() {
    const ha = document.querySelector('home-assistant');

    if (ha && ha.shadowRoot) {
      const haMain = ha.shadowRoot.querySelector('home-assistant-main');

      if (haMain && haMain.shadowRoot) {
        return haMain.shadowRoot.querySelector('ha-panel-lovelace');
      }
    }

    return null;
  }

  private _getDashboardConfig(): (SharedTemplateConfig & { views?: LovelaceViewWithVars[] }) | undefined {
    const panel = this.getLovelacePanel() as LovelacePanelWithVars | null;
    return panel?.lovelace?.config;
  }

  /**
   * The view this card is on, found the way Home Assistant routes views: the URL's view segment
   * matches a view's `path`, or is its index; no segment means the first view (from #171).
   */
  private _getViewConfig(): LovelaceViewWithVars | undefined {
    const views = this._getDashboardConfig()?.views;
    if (!Array.isArray(views) || views.length === 0) {
      return undefined;
    }

    const segment = decodeURIComponent(window.location.pathname.split('/')[2] ?? '');
    const byPath = views.find((view) => view.path === segment);
    if (byPath) {
      return byPath;
    }

    const index = segment === '' ? 0 : Number(segment);
    return Number.isInteger(index) ? views[index] : undefined;
  }

  private getLovelaceConfig(): TemplateVars | undefined {
    return this._asVariables(this._getDashboardConfig()?.nunjucks_template_card_vars);
  }

  private getLovelaceViewVars(): TemplateVars | undefined {
    return this._asVariables(this._getViewConfig()?.nunjucks_template_card_vars);
  }

  private getLovelaceStaticVars(): TemplateVars | undefined {
    return this._asVariables(this._getDashboardConfig()?.nunjucks_template_card_staticVars);
  }

  private getLovelaceViewStaticVars(): TemplateVars | undefined {
    return this._asVariables(this._getViewConfig()?.nunjucks_template_card_staticVars);
  }

  /** Entities every nunjucks-template-card on this dashboard and view watches (from #171). */
  private getLovelaceEntities(): unknown[] {
    return [
      this._getDashboardConfig()?.nunjucks_template_card_entities,
      this._getViewConfig()?.nunjucks_template_card_entities,
    ].filter((entities) => entities !== undefined && entities !== null);
  }

  private _asVariables(localVars: unknown): TemplateVars | undefined {
    if (Array.isArray(localVars)) {
      return localVars as unknown[];
    }

    if (localVars && typeof localVars === 'object') {
      return localVars as { [key: string]: unknown };
    }

    return undefined;
  }

  protected shouldUpdate(changedProps: PropertyValues): boolean {
    if (!this._initialized) {
      this._initialize();
    }

    // A new config or freshly loaded card helpers must always render, even when the same update
    // also carries a hass push with no watched entity changes (#201).
    if (changedProps.has('_config') || changedProps.has('_helpers')) {
      return true;
    }

    const oldHass = changedProps.get('hass') as HomeAssistant | undefined;
    if (!this._config || !this.hass) {
      return true;
    }

    let oldEntities: string[];
    let currentEntities: string[];
    try {
      oldEntities = oldHass ? this._resolveEntities(oldHass) : [];
      currentEntities = this._resolveEntities(this.hass);
    } catch {
      // Template errors are already logged and replaced; anything else unexpected re-renders.
      return true;
    }

    if (currentEntities.some((entityId) => entityId.startsWith('_') && changedProps.has(entityId))) {
      return true;
    }

    // Updates requested by requestUpdate usually don't have hass and should not always trigger updates.
    if (!oldHass) {
      return changedProps.has('hass');
    }

    if (oldEntities.length !== currentEntities.length) {
      return true;
    }

    return currentEntities.some(
      (entityId, index) =>
        !entityId.startsWith('_') &&
        (entityId !== oldEntities[index] || this.hass?.states[entityId] !== oldHass.states[entityId]),
    );
  }

  public getCardSize(): number | Promise<number> {
    const element = this.shadowRoot?.querySelector('#card > *') as LovelaceCard | null | undefined;
    if (element) {
      return computeCardSize(element);
    }

    // A masonry view sizes each card before adding it to the page, so before this card has
    // rendered: measure the inner card off the page instead of reporting 1 (#45).
    if (this._config?.card) {
      return this._measureUnrendered();
    }

    return 1;
  }

  private async _measureUnrendered(): Promise<number> {
    if (!this._helpers) {
      await this._helpersLoading;
    }
    if (!this._helpers || !this.hass || !this._config) {
      return 1;
    }

    try {
      // The first render reuses this element when the evaluated config is still the same.
      return await computeCardSize(this._buildElement() as unknown as LovelaceCard);
    } catch (error) {
      console.error('nunjucks-template-card: unable to measure the card', error);
      return 1;
    }
  }

  protected render(): TemplateResult | void {
    if (
      !this._config ||
      !this.hass ||
      !this._helpers ||
      (!this._config.card && !this._config.row && !this._config.element)
    ) {
      return html``;
    }

    return html` <div id="card">${this._buildElement()}</div> `;
  }

  /** Evaluates the config's templates and returns the inner card, row or element for the result. */
  private _buildElement(): CreatedElement {
    const context = this._getContext(this.hass);
    const sourceConfig = this._config?.card ?? this._config?.row ?? this._config?.element;
    // Evaluation builds new objects, so the stored config is never mutated.
    const config = this._evaluateConfig(sourceConfig as ConfigObject, true);
    const style = this._config?.style ? this._evaluateValue(this._config.style, context) : {};

    const element = this._getElement(config);
    element.hass = this.hass;

    if (this._config?.element) {
      const styleRecord = this._asStyleRecord(style);
      if (styleRecord) {
        Object.keys(styleRecord).forEach((prop) => {
          this.style.setProperty(prop, styleRecord[prop]);
        });
      }
      const configStyle = this._asStyleRecord(config.style);
      if (configStyle) {
        Object.keys(configStyle).forEach((prop) => {
          element.style.setProperty(prop, configStyle[prop]);
        });
      }
    }

    return element;
  }

  /** Returns the current inner element, or a new one when the evaluated config changed. */
  private _getElement(config: ConfigObject): CreatedElement {
    const key = JSON.stringify(config);
    if (this._element && key === this._elementConfigKey) {
      return this._element;
    }

    const helpers = this._helpers as CardHelpers;
    const element = this._config?.card
      ? helpers.createCardElement(config)
      : this._config?.row
        ? helpers.createRowElement(config)
        : helpers.createHuiElement(config);

    // A custom card whose element is not defined yet is created as a placeholder that fires
    // ll-rebuild once it is. Recreate it then.
    element.addEventListener(
      'll-rebuild',
      (ev: Event) => {
        ev.stopPropagation();
        if (this._element === element) {
          this._element = undefined;
          this._elementConfigKey = undefined;
          // Goes through `_helpers` because shouldUpdate skips updates without a relevant change.
          this.requestUpdate('_helpers');
        }
      },
      { once: true },
    );

    this._element = element;
    this._elementConfigKey = key;
    return element;
  }

  protected updated(): void {
    if (!this.hass?.connection) return;

    let entities: string[];
    try {
      entities = this._resolveEntities(this.hass);
    } catch {
      entities = [];
    }

    this._specialEntities.forEach((unsubscribe: () => void, entity: string) => {
      if (!entities.includes(entity)) {
        unsubscribe();
        this._specialEntities.delete(entity);
      }
    });

    for (const entity of entities) {
      if (this._specialEntities.has(entity)) continue;
      if (entity === '_resize') {
        window.addEventListener('resize', this._handleResize);
        this._specialEntities.set(entity, () => {
          window.removeEventListener('resize', this._handleResize);
        });
      } else if (entity.startsWith('_energy')) {
        const start = Date.now();
        const energyPresent = (resolve: (value: void | PromiseLike<void>) => void) => {
          if ((this.hass?.connection as unknown as Connection | undefined)?.[entity] !== undefined) resolve();
          else if (Date.now() - start > 5000) resolve();
          else
            setTimeout(() => {
              energyPresent(resolve);
            }, 100);
        };
        new Promise<void>(energyPresent)
          .then(() => {
            const collection = (this.hass?.connection as Connection | undefined)?.[entity];
            if (collection?.subscribe === undefined || this._specialEntities.has(entity)) return;
            this._specialEntities.set(
              entity,
              collection.subscribe((data: Record<string, unknown>) => {
                for (const key of ['start', 'end', 'compare']) if (data[key] !== undefined) collection[key] = data[key];
                this._contextCache = undefined;
                this.requestUpdate(entity, true);
              }),
            );
          })
          .catch((err: unknown) => {
            console.error('Error in Promise: ', err);
          });
      }
    }
  }

  /**
   * ha-nunjucks loads labels, integrations and repairs issues when a template first needs them, and
   * renders those templates empty until then. Evaluate everything again once they arrive.
   */
  private _handleRegistryUpdated = () => {
    this._contextCache = undefined;
    this._statics = undefined;
    // Goes through `_helpers` because shouldUpdate skips updates without a relevant change.
    this.requestUpdate('_helpers');
  };

  public connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener(REGISTRY_UPDATED, this._handleRegistryUpdated);
    // The registries may have arrived before the card was added, for example after getCardSize.
    this._handleRegistryUpdated();
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener(REGISTRY_UPDATED, this._handleRegistryUpdated);
    this._specialEntities.forEach((unsubscribe) => unsubscribe());
    this._specialEntities.clear();
    if (this._updateTimer) window.clearTimeout(this._updateTimer);
  }

  private _initialize(): void {
    if (this.hass === undefined) return;
    if (this._config === undefined) return;
    if (this._helpers === undefined) return;
    this._initialized = true;
  }

  private async loadCardHelpers(): Promise<void> {
    try {
      const helpersFactory = await this._waitForCardHelpers(NunjucksTemplateCard._HELPERS_TIMEOUT_MS);
      this._helpers = await Promise.race<CardHelpers>([
        helpersFactory(),
        new Promise<CardHelpers>((_, reject) =>
          setTimeout(
            () => reject(new Error('Timed out while resolving card helpers')),
            NunjucksTemplateCard._HELPERS_TIMEOUT_MS,
          ),
        ),
      ]);
      this.requestUpdate();
    } catch (error) {
      console.error('Unable to load Home Assistant card helpers', error);
    }
  }

  private async _waitForCardHelpers(timeoutMs: number): Promise<() => Promise<CardHelpers>> {
    const start = Date.now();

    while (Date.now() - start < timeoutMs) {
      const maybeLoader = (window as WindowWithCardHelpers).loadCardHelpers;
      if (typeof maybeLoader === 'function') {
        return maybeLoader;
      }

      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    throw new Error('window.loadCardHelpers was not available in time');
  }

  private _asStyleRecord(value: unknown): Record<string, string> | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return undefined;
    }

    const style: Record<string, string> = {};
    Object.entries(value as Record<string, unknown>).forEach(([key, entry]) => {
      if (entry !== undefined && entry !== null) {
        style[key] = String(entry);
      }
    });

    return style;
  }

  /**
   * Evaluates a config object. With `asOutput`, the result is exposed to its own templates as
   * `output` while it is built, so a template can read keys evaluated before it (from #159).
   */
  private _evaluateConfig(config: ConfigObject, asOutput = false): ConfigObject {
    const context = this._getContext(this.hass);
    context.output = undefined;
    const result = this._evaluateValue(config, context, asOutput) as ConfigObject;
    context.output = undefined;
    return result;
  }

  /**
   * Resolves the watched entity ids. `entities` may be a list whose items are templates, or a
   * single template. Nunjucks renders lists as comma separated text, so any item may expand to
   * several ids. Ids containing `*` are expanded to the matching entities in `hass` (#95).
   */
  private _resolveEntities(hass: HomeAssistant): string[] {
    // Dashboard and view entities are watched by every card, in addition to the card's own.
    const entities = [...this.getLovelaceEntities(), this._config?.entities].filter((source) => source !== undefined);
    if (entities.length === 0) {
      return [];
    }

    const context = this._getContext(hass);
    context.output = undefined;
    const evaluated = this._evaluateValue(entities, context);
    const list = Array.isArray(evaluated) ? evaluated.flat(Infinity) : [evaluated];

    const ids = list
      .filter((entity) => entity !== undefined && entity !== null)
      .flatMap((entity) => String(entity).split(/[\s,]+/))
      .filter((entity) => entity !== '');
    return expandWildcards(ids, Object.keys(hass.states));
  }

  private _evaluateTemplate(template: string, hassOverride?: HomeAssistant): unknown {
    return this._evaluateValue(template, this._getContext(hassOverride ?? this.hass));
  }

  private _evaluateValue(value: unknown, context: EvalContext, isOutputRoot = false): unknown {
    if (Array.isArray(value)) {
      return value.map((item) => this._evaluateValue(item, context));
    }

    if (value && typeof value === 'object') {
      // A nested nunjucks-template-card evaluates its own templates with its own variables.
      if ((value as ConfigObject).type === NESTED_CARD_TYPE) {
        return value;
      }

      const result: ConfigObject = {};
      if (isOutputRoot) {
        context.output = result;
      }
      Object.entries(value as ConfigObject).forEach(([key, entry]) => {
        result[key] = this._evaluateValue(entry, context);
      });
      return result;
    }

    if (typeof value === 'string') {
      return this._evaluateString(value, context, 'template');
    }

    return value;
  }

  /**
   * Renders one template or variable. A failure is logged and replaced by null, so one broken
   * template doesn't blank the whole card.
   */
  private _evaluateString(template: string, context: EvalContext, variableName: string): unknown {
    if (template.startsWith(LITERAL_PREFIX)) {
      return template.slice(LITERAL_PREFIX.length);
    }
    if (!context.hass || !hasTemplate(template)) {
      return template;
    }

    try {
      return renderTemplate(context.hass as unknown as Parameters<typeof renderTemplate>[0], template, {
        vars: context.vars,
        svars: context.svars,
        config: context.config,
        output: context.output,
        ...context.named,
      });
    } catch (error) {
      console.error('Failed to evaluate template', {
        template,
        variableName,
        evaluatedVariables: context.vars,
        error,
      });
      return null;
    }
  }

  /**
   * Returns the variables evaluated against `hass`. The context is cached for the current hass
   * object so variables run once per update instead of once per template.
   */
  private _getContext(hass: HomeAssistant | undefined): EvalContext {
    const cached = this._contextCache;
    if (cached && cached.hass === hass && cached.config === this._config) {
      return cached;
    }

    const context = this._buildContext(hass);
    this._contextCache = context;
    return context;
  }

  private _buildContext(hass: HomeAssistant | undefined): EvalContext {
    const statics = this._getStatics(hass);
    const context: EvalContext = {
      hass,
      config: this._config,
      vars: [] as unknown as EvalVars,
      svars: statics.svars,
      // A regular variable overrides a static one with the same name.
      named: { ...statics.named },
    };

    // Dashboard, then view, then card variables: each level can build on (and override) the one before.
    this._evaluateSources(
      [this.getLovelaceConfig(), this.getLovelaceViewVars(), this._config?.variables],
      context,
      context.vars,
      'variables',
    );
    return context;
  }

  /**
   * Static variables are evaluated once, the first time hass is available after `setConfig`, and
   * reused until the config changes.
   */
  private _getStatics(hass: HomeAssistant | undefined): StaticVars {
    if (this._statics) {
      return this._statics;
    }

    const svars = [] as unknown as EvalVars;
    const context: EvalContext = {
      hass,
      config: this._config,
      vars: [] as unknown as EvalVars,
      svars,
      named: {},
    };
    this._evaluateSources(
      [this.getLovelaceStaticVars(), this.getLovelaceViewStaticVars(), this._config?.staticVariables],
      context,
      svars,
      'staticVariables',
    );

    const statics: StaticVars = { svars, named: context.named };
    if (hass) {
      this._statics = statics;
    }
    return statics;
  }

  /** Evaluates variables into `target`, lists first; each variable can use the ones before it. */
  private _evaluateSources(sources: TemplateVars[], context: EvalContext, target: EvalVars, label: string): void {
    const arraySources: unknown[] = [];
    const namedSources: Record<string, unknown> = {};
    for (const source of sources) {
      if (Array.isArray(source)) {
        arraySources.push(...source);
      } else if (source && typeof source === 'object') {
        Object.assign(namedSources, source);
      }
    }

    arraySources.forEach((source, index) => {
      target.push(this._evaluateVariable(source, context, `${label}[${index}]`));
    });

    Object.entries(namedSources).forEach(([name, source]) => {
      const value = this._evaluateVariable(source, context, name);
      target[name] = value;
      context.named[name] = value;
    });
  }

  private _evaluateVariable(source: unknown, context: EvalContext, variableName: string): unknown {
    return typeof source === 'string' ? this._evaluateString(source, context, variableName) : source;
  }
}

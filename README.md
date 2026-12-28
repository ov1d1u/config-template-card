# Nunjucks Template Card

📝 Templatable Configuration Card

[![GitHub Release][releases-shield]][releases]
[![License][license-shield]](LICENSE.md)
[![hacs_badge](https://img.shields.io/badge/HACS-Default-orange.svg?style=for-the-badge)](https://github.com/hacs/integration)

![Project Maintenance][maintenance-shield]
[![GitHub Activity][commits-shield]][commits]

[![Discord][discord-shield]][discord]
[![Community Forum][forum-shield]][forum]

[![Twitter][twitter]][twitter]
[![Github][github]][github]

This card is for [Lovelace](https://www.home-assistant.io/lovelace) on [Home Assistant](https://www.home-assistant.io/) that allows you to template your card, row, or element configuration using [Jinja2-like Nunjucks templates](https://mozilla.github.io/nunjucks/templating.html), powered by [ha-nunjucks](https://github.com/Nerwyn/ha-nunjucks). Templates are rendered synchronously on the frontend using the `hass` object, so they behave like Home Assistant's own Jinja2 templates without needing the backend.

## Minimum Home Assistant Version

Home Assistant version 2026.2.3 or higher is required as of release 2.0.0 of nunjucks-template-card

## Support

Hey dude! Help me out for a couple of :beers: or a :coffee:!

[![coffee](https://www.buymeacoffee.com/assets/img/custom_images/black_img.png)](https://www.buymeacoffee.com/zJtVxUAgH)

## Installation

Use [HACS](https://hacs.xyz) or follow this [guide](https://github.com/thomasloven/hass-config/wiki/Lovelace-Plugins)

```yaml
resources:
  - url: /local/nunjucks-template-card.js
    type: module
```

## Options

| Name      | Type   | Requirement  | Description |
| --------- | ------ | ------------ | ----------- |
| type      | string | **Required** | `custom:nunjucks-template-card` |
| entities  | list   | **Required** | List of entity strings that should be watched for updates. Templates can be used here, either per item or as one template that renders a comma separated list. `*` matches any characters (see [Wildcards in entities](#wildcards-in-entities)). Entities starting with `_` are used for special purposes (see [Special entities](#special-entities)) |
| variables | list or object | **Optional** | Variables, which can be templates, that can be used in your templates and indexed using `vars` or by name |
| staticVariables | list or object | **Optional** | Like `variables`, but evaluated once when the card loads (see [Static variables](#static-variables)) |
| card      | object | **Optional**\* | Card configuration |
| row       | object | **Optional**\* | Row configuration, for use inside an Entities card |
| element   | object | **Optional**\* | Element configuration, for use inside a Picture elements card or as a badge |
| style     | object | **Optional** | Style configuration for the wrapper (for example `top`/`left` inside a Picture elements card) |

\* One of `card`, `row` or `element` must be provided.

Templates are evaluated again when the card's own configuration changes or when any entity listed in `entities` changes. Entities that are not listed do not trigger an update, even if a template reads them. The inner card is only re-created when its evaluated configuration is different.

### Defining `variables`

`variables` may be a list:

```yaml
variables:
  - "{{ states('input_number.level') }}"
  - '{{ vars[0] | float * 2 }}'
```

or an object:

```yaml
variables:
  LEVEL: "{{ states('input_number.level') }}"
  DOUBLE: '{{ LEVEL | float * 2 }}'
```

Either way, a variable can use the variables defined before it: `vars[0]` in a list, or the earlier name (also `vars['LEVEL']`) in an object.

A template always renders to a string, or to a boolean when the result is `true` or `false`, so convert numbers with `| float` or `| int`. Variables that aren't strings, such as a number or a list written in YAML, keep their type. If you need multiple fields of an entity, read them in the templates that use them rather than storing the whole state object in a variable.

### Available variables for templating

Templates are rendered with [ha-nunjucks](https://github.com/Nerwyn/ha-nunjucks), so anything documented there is available here, including the [Home Assistant template functions](https://www.home-assistant.io/template-functions/) (`states()`, `is_state()`, `state_attr()`, `now()`, etc.).

| Variable | Description |
| -------- | ----------- |
| `hass`   | The [hass](https://developers.home-assistant.io/docs/frontend/data/) object, e.g. `hass.states['light.bed_light'].state` or `hass.user.name` |
| `vars`   | Defined by `variables`. For a list, `vars` is indexed from 0. For an object, it is indexed by name, and the variables are also available by name without using `vars` at all |
| `svars`  | Static variables from `staticVariables` and `nunjucks_template_card_staticVars`, indexed like `vars`. Named static variables are also available by name |
| `config` | This card's own configuration, before templates are evaluated. For example `config.card.entity` is the inner card's entity, and custom top-level keys are available too |
| `output` | The inner card's configuration built so far. Keys are evaluated in order, so a template can read keys above it, for example `output.entities \| length` |

## Examples

```yaml
type: 'custom:nunjucks-template-card'
variables:
  LIGHT_STATE: "{{ states('light.bed_light') }}"
  GARAGE_STATE: "{{ states('cover.garage_door') }}"
entities:
  - light.bed_light
  - cover.garage_door
  - alarm_control_panel.alarm
  - climate.ecobee
card:
  type: "{{ 'glance' if LIGHT_STATE == 'on' else 'entities' }}"
  entities:
    - entity: alarm_control_panel.alarm
      name: "{{ 'Close the garage!' if GARAGE_STATE == 'open' and is_state('alarm_control_panel.alarm', 'armed_home') else '' }}"
    - entity: binary_sensor.basement_floor_wet
    - entity: climate.ecobee
      name: "{{ 'Cozy' if state_attr('climate.ecobee', 'current_temperature') | float > 22 else 'Too Hot/Cold' }}"
    - entity: cover.garage_door
    - entity: "{{ 'light.bed_light' if LIGHT_STATE == 'on' else 'climate.ecobee' }}"
      icon: "{{ 'mdi:hotel' if GARAGE_STATE == 'open' else '' }}"
```

### Templated entities example

```yaml
type: 'custom:nunjucks-template-card'
variables:
  - "{{ hass.states['sensor.light'].entity_id }}"
entities:
  - '{{ vars[0] }}'
card:
  type: light
  entity: '{{ vars[0] }}'
  name: "{{ 'Light On' if is_state(vars[0], 'on') else 'Light Off' }}"
```

### Wildcards in entities

An entity id containing `*` watches every entity that matches it, where `*` stands for any run of characters. This is useful when an inner card such as auto-entities picks its own entities and the card should update when any of them changes:

```yaml
type: custom:nunjucks-template-card
variables:
  THRESHOLD: "{{ states('input_number.power_threshold') }}"
entities:
  - input_number.power_threshold
  - sensor.*_power
card:
  type: custom:auto-entities
  card:
    type: grid
    title: 'Above {{ THRESHOLD }} W'
  filter:
    include:
      - entity_id: sensor.*_power
```

- Matches are found again on every state update, so an entity added later is watched too.
- Patterns work in templates (`sensor.{{ ROOM }}_*`) and in dashboard or view `nunjucks_template_card_entities`.
- Every other character is matched literally.
- `*` on its own watches every entity, which evaluates the card's templates on every state change in Home Assistant; the card logs a warning if you use it.

### Special entities

An entity id starting with an underscore `_` triggers card updates on special events that are not connected to state changes:

- `_resize` triggers card updates when the window is resized.
- `_<energy_date_selection_collection_key>` triggers card updates when the `energy-date-selection` with the corresponding `collection_key` updates. All collection keys need to begin with `energy`. See the [Energy cards documentation](https://www.home-assistant.io/dashboards/energy/#energy-date-picker) for further information.

```yaml
- type: energy-date-selection
  collection_key: energy_collection_key
- type: custom:nunjucks-template-card
  variables:
    NARROW: "{{ match_media('(max-width: 600px)') }}"
    STARTDATE: '{{ hass.connection._energy_collection_key.start }}'
  entities:
    - _resize
    - _energy_collection_key
  card:
    ...
```

### Picture-elements card example

```yaml
type: picture-elements
image: https://upload.wikimedia.org/wikipedia/commons/4/49/Koala_climbing_tree.jpg
elements:
  - type: 'custom:nunjucks-template-card'
    variables:
      - "{{ states('light.bed_light') }}"
    entities:
      - light.bed_light
      - sensor.light_icon_color
    element:
      type: icon
      icon: "{{ 'mdi:home' if vars[0] == 'on' else 'mdi:circle' }}"
      style:
        '--paper-item-icon-color': '{{ states("sensor.light_icon_color") }}'
    style:
      top: 47%
      left: 75%
```
The `style` object on the element configuration is applied to the element itself, the `style` object on the `nunjucks-template-card` is applied to the surrounding card, both can contain templated values. For example, in order to place the card properly, the `top` and `left` attributes must always be configured on the `nunjucks-template-card`.

### Entities card example

```yaml
type: entities
entities:
  - type: 'custom:nunjucks-template-card'
    variables:
      - "{{ states('light.bed_light') }}"
    entities:
      - light.bed_light
    row:
      type: section
      label: "{{ 'Light On' if vars[0] == 'on' else 'Light Off' }}"
  - entity: light.bed_light
```

### Badge example

```yaml
badges:
  - type: custom:nunjucks-template-card
    entities:
      - sun.sun
    element:
      type: custom:hui-entity-badge
      entity: sun.sun
      show_name: true
      name: "{{ 'Day' if is_state('sun.sun', 'above_horizon') else 'Night' }}"
```

A badge uses `element` with the badge's element name (`custom:hui-entity-badge` for the standard entity badge).

## Static variables

`staticVariables` work like `variables`, but are evaluated only once: the first time Home Assistant data is available after the card loads, and again only when the card's configuration changes, the card is added back to the page, or Home Assistant's labels, integrations or repairs data loads or changes. Use them for values that don't change, or are expensive to compute:

```yaml
type: custom:nunjucks-template-card
staticVariables:
  NAME: "{{ state_attr('climate.living_room', 'friendly_name') }}"
variables:
  TEMP: "{{ state_attr('climate.living_room', 'current_temperature') }}"
entities:
  - climate.living_room
card:
  type: entities
  title: '{{ NAME }}: {{ TEMP }}°'
  entities:
    - climate.living_room
```

Static variables are available as `svars` (`svars[0]` for a list, `svars.NAME` for an object) and by name. Regular variables can use them, and a regular variable with the same name takes precedence.

## Dashboard and view wide variables

If you need the same variables in multiple cards, define them once for the whole dashboard, or for one view, instead of in each card. The same works for entities every card should watch:

```yaml
title: My dashboard

nunjucks_template_card_vars:
  HOME: "{{ state_attr('zone.home', 'friendly_name') }}"

views:
  - title: Kitchen
    path: kitchen
    nunjucks_template_card_vars:
      ROOM: '{{ HOME }} / Kitchen'
    nunjucks_template_card_entities:
      - light.kitchen
    cards:
      - type: custom:nunjucks-template-card
        card:
          type: entities
          title: '{{ ROOM }}'
          entities:
            - light.kitchen
```

- `nunjucks_template_card_vars` at the dashboard root applies to every card on the dashboard. On a view, it applies only to cards on that view.
- Variables load dashboard first, then view, then card, so each level can use the ones before it, and a later level overrides an earlier variable with the same name.
- `nunjucks_template_card_staticVars` works the same way for [static variables](#static-variables).
- `nunjucks_template_card_entities`, at the dashboard root or on a view, is added to every card's watch list. A card can then leave out its own `entities`.
- Both lists and objects are supported, just like a card's `variables`. You can mix the two. If more than one level uses a list, they are joined in the same order in `vars`.

## Writing templates

All templates must be enclosed by `{{ }}` or `{% %}`, following [Nunjucks](https://mozilla.github.io/nunjucks/templating.html)/Jinja2 syntax. Each `{{ }}` or `{% %}` tag must open and close on the same line. Plain JavaScript `${}` templates are not supported.

Nunjucks escapes HTML characters in rendered values, so an apostrophe in a value becomes `&#39;`. Add `| safe` to keep the text as it is: `{{ state_attr('light.kitchen', 'friendly_name') | safe }}`.

A `custom:nunjucks-template-card` nested inside another one (for example inside a `vertical-stack`) evaluates its own templates with its own `variables`; the outer card leaves that part of its config untouched. Use dashboard-wide variables for values both need.

### Using `config` and `output`

`config` lets a template refer to the card's own options instead of repeating them, which helps when the same card is copied for several entities:

```yaml
type: custom:nunjucks-template-card
entities:
  - binary_sensor.door
card:
  type: entity
  entity: binary_sensor.door
  name: "{{ 'Open' if is_state(config.card.entity, 'on') else 'Closed' }}"
```

`output` reads values that were already evaluated earlier in the same card, for example `title: '{{ output.entities | length }} entities'` below an `entities` list.

### Passing text through untouched

Start a value with `$! ` (dollar, exclamation mark, space) to pass it through as plain text, with the prefix removed. Use this when a value contains templates meant for the inner card, such as a Markdown card's own Jinja templates:

```yaml
type: custom:nunjucks-template-card
entities:
  - sun.sun
card:
  type: markdown
  title: "Sun: {{ states('sun.sun') }}"
  # The Markdown card receives this template and renders it itself
  content: $! {{ states('sun.sun') }}
```

### When a template fails

If a template throws an error (for example calling a function that doesn't exist), the error is logged to the browser console and the card keeps rendering, with `null` as the value of that option or variable.

## Upgrading from 1.x

- Home Assistant 2026.2.3 or newer is required.
- Dashboard-wide list variables now come first in `vars`, before the card's own. If you used `vars[0]` for a card variable while also defining dashboard list variables, update the index or switch to named variables.
- Named card variables now load after dashboard variables, so they can use (and override) them. Before, the dashboard's value won.
- A nested `custom:nunjucks-template-card` now evaluates its own templates, so it can no longer use the outer card's variables.

[Troubleshooting](https://github.com/thomasloven/hass-config/wiki/Lovelace-Plugins)

## Credits

This card is based on [config-template-card](https://github.com/iantrich/config-template-card) by [Ian Richardson (@iantrich)](https://github.com/iantrich), which pioneered templatable Lovelace card, row, and element configuration. This fork renames the project and swaps the original JavaScript `${}` template evaluation for Jinja2-style templates rendered with [ha-nunjucks](https://github.com/Nerwyn/ha-nunjucks) by [@Nerwyn](https://github.com/Nerwyn).

## Developers

Fork and then clone the repo to your local machine. Node.js 20.19 or newer is required (`nvm use` picks up the version in `.nvmrc`). From the cloned directory run

`yarn install && yarn build`

Every pull request's **Build** check uploads the built `nunjucks-template-card.js` as an artifact. Download it from the check's summary page to test a change before it is released.

[commits-shield]: https://img.shields.io/github/commit-activity/y/custom-cards/config-template-card.svg?style=for-the-badge
[commits]: https://github.com/custom-cards/config-template-card/commits/master
[discord]: https://discord.gg/Qa5fW2R
[discord-shield]: https://img.shields.io/discord/330944238910963714.svg?style=for-the-badge
[forum-shield]: https://img.shields.io/badge/community-forum-brightgreen.svg?style=for-the-badge
[forum]: https://community.home-assistant.io/t/100-templatable-lovelace-configuration-card/105241
[license-shield]: https://img.shields.io/github/license/custom-cards/config-template-card.svg?style=for-the-badge
[maintenance-shield]: https://img.shields.io/badge/maintainer-Ian%20Richardson%20%40iantrich-blue.svg?style=for-the-badge
[releases-shield]: https://img.shields.io/github/release/custom-cards/config-template-card.svg?style=for-the-badge
[releases]: https://github.com/custom-cards/config-template-card/releases
[twitter]: https://img.shields.io/twitter/follow/iantrich.svg?style=social
[github]: https://img.shields.io/github/followers/iantrich.svg?style=social

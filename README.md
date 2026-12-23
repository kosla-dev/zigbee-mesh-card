# Zigbee Mesh Card

A Lovelace card that draws your **ZHA** Zigbee network as a live bubble map, and shows which devices need attention.

![Zigbee Mesh Card](docs/screenshot-dark.jpg)

- **Coordinator in the centre, routers on a ring, end devices grouped** around the router they are joined to. Each router's group has its own colour.
- **Real routes.** A router's main link follows the ZHA routing tables. When ZHA has no route, the card estimates the link from neighbour LQI, and the tooltip says which one it used.
- **Issues at a glance.** The card flags devices that are unavailable, have gone silent, have a low battery, have a weak signal or never finished their interview. A chip opens the list, and a click on a row zooms to that device.
- **Signal history.** The tooltip shows an LQI sparkline from the device's `*_lqi` sensor, if it is enabled. Otherwise it uses samples the card keeps in the browser for the last 24 hours.
- **Search and filters:** All, routers, end devices or issues only. Press Enter to zoom to the matches.
- **Zoom and pan** with the mouse wheel, by dragging, by pinching on touch screens or with the + / − buttons. The map cannot be zoomed out past the whole network.
- **Phone friendly.**
  - The first tap shows the details and the second tap opens the device.
  - It works with [hass-swipe-navigation](https://github.com/zanna-37/hass-swipe-navigation): at full view a swipe changes the dashboard view, and when zoomed in a swipe pans the map.
- **Refresh** starts a ZHA topology scan and redraws the map as the results arrive.
- Has a visual editor, works in light and dark themes and in sections views, and respects "reduce motion".

## Requirements

- Home Assistant with the **ZHA** integration.
- The card must be viewed by an **administrator** account, because ZHA shares its network data only with administrators. Other users see a short note instead of the map.
- Zigbee2MQTT is not supported yet. Support is planned for a later version.

<!-- ha-marketplace:exclude-start -->
## Installation

### Marketplace (Home Assistant 2026.11 and later)

[![Open your Home Assistant instance and open this repository in the Marketplace.](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=kosla-dev&repository=zigbee-mesh-card&category=plugin)

1. Click the badge above, or open **Settings → Marketplace → Add from link** and enter `kosla-dev/zigbee-mesh-card`.
2. Open **Zigbee Mesh Card** and select **Install**, then reload the browser.

### HACS (Home Assistant 2026.10 and older)

1. HACS → ⋮ → **Custom repositories** → add `https://github.com/kosla-dev/zigbee-mesh-card` with the type **Dashboard**.
2. Install **Zigbee Mesh Card** and reload the browser.

### Manual

1. Copy `zigbee-mesh-card.js` from the latest release to `/config/www/`.
2. Go to **Settings → Dashboards → ⋮ → Resources** and add `/local/zigbee-mesh-card.js` as a JavaScript module.
<!-- ha-marketplace:exclude-end -->

## Usage

```yaml
type: custom:zigbee-mesh-card
```

The map looks best in a **panel** view, or as a full-width card in a sections view.

| Option | Default | Description |
|---|---|---|
| `title` | `Zigbee Network` | Card title |
| `height` | fills the space | CSS height, e.g. `600px` or `calc(100vh - 120px)` |
| `refresh_minutes` | `5` | How often the card reloads ZHA data. This only reloads data and does not start a scan. |
| `tap_action` | `device` | `device` opens the device page, `more-info` opens the device's main entity and `none` only shows the details |
| `show_toolbar` | `true` | Search and filter row |
| `show_legend` | `true` | Legend row |
| `animate` | `true` | Flowing links and pulses (always off with "reduce motion") |
| `lqi_good` | `150` | LQI from which a link is drawn green |
| `lqi_weak` | `80` | LQI below which a link is red and listed as an issue |
| `battery_low` | `20` | Battery % at or below which a device is listed as an issue |
| `router_offline_minutes` | `60` | Minutes without a message before a router is listed as silent |
| `end_device_offline_hours` | `5` | Hours without a message before an end device is listed as silent |

## How to read the map

- **Thick, bright lines** are a router's main link towards the coordinator. The badge on the line shows its LQI.
- **Faint curves** are other mesh links between routers. You can hide them with **Mesh links**. On large networks they start hidden.
- **Dotted lines** join an end device to its parent.
- **A ring around an end device** shows its battery level.
- **A pulsing red or orange ring** marks a device with an issue.
- **Grey dashed** marks a device or link that is unavailable.

The map shows ZHA's last topology scan. Battery-powered end devices sleep, so their LQI is the value their parent last saw. A line on the map is not proof of the path a particular message took.

## Privacy

Everything runs in your browser and talks only to your own Home Assistant. Signal samples are stored in the browser's `localStorage` under the key `zigbee-mesh-card-lqi`.

## License

MIT

This card was written with the help of an AI coding assistant (Claude Code) and tested on a real ZHA network.

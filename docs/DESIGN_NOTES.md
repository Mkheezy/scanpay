# Kelzi — motion and product story

Applied skills: Emil Design Engineering, Animate, Choreograph, Apple Design, UI UX Pro Max. Native HTML controls and dialogs retain browser focus and keyboard behavior. CSS transitions and the Web Animations API handle motion without a runtime dependency.

## Design review

| Before | After | Why |
| --- | --- | --- |
| Photo and static phone | Titanium product theatre with four connected states | Explain how scan, order, split and pay belong together |
| One long marketing page | Product, guest experience, restaurant and opportunity pages | Give each audience enough substance |
| Repeated cards | Editorial photo breaks, animated diagrams and interactive simulations | Vary pacing while keeping each section purposeful |
| Passive bill total | Working sample order and shared restaurant ticket | Let an investor test the idea |

## Timeline, specified before implementation

| Element | Role | Starts | Duration | Motion | Relationship |
| --- | --- | --- | --- | --- | --- |
| Hero headline | Lead | 0ms | 600ms | 12px rise and fade | First reading beat |
| Hero description | Support | 120ms | 500ms | 8px rise and fade | Overlaps headline |
| Hero actions | Support | 200ms | 400ms | 6px rise and fade | Overlaps description |
| Product theatre | Lead visual | 0ms | 600ms | Fade only | Arrives together, no nested entrance |
| Phone screen state | Lead | Chapter selection | 240ms | 8px shift and fade | Explains the current chapter |
| Supporting receipt | Support | Chapter selection | 240ms | Translate and opacity | Together with phone state |
| Scan beam | Support | Scan chapter | 1800ms | Transform | Explains code recognition |
| Section reveal | Lead | Viewport entry | 500ms | 12px rise and fade | One entrance per container |
| Navigation dialog | Lead | Open | 200ms | Scale .97 and opacity | All content carried together |

## Stillness

- Backgrounds and orbit tracks stay still: motion belongs to the product.
- Prices update immediately: never make someone wait to read an amount.
- Navigation items appear together, with no stagger.
- Keyboard interaction skips motion; reduced-motion preference disables automatic chapters and removes spatial movement.
- Autoplay pauses offscreen, in a hidden tab, on focus or interaction, and via the visible pause control.

## Feel check

Check chapter swaps during rapid clicks, scan beam at the moment of connection, and the hero entrance at slow playback. The key test is whether scan → order → split → pay reads as one product, rather than four unrelated animations. View on a real phone before public launch.

All numbers in the opportunity calculator are editable illustrative assumptions. No customer adoption, financial return or production integration is asserted. Order and payment actions here are simulations. Existing full demo remains linked separately.

## Apple reference — 30 November 2026

Reference inspected live: https://www.apple.com/ (homepage and Store). Applied the information hierarchy and spacing, without copying assets or brand styling.

| Before | After | Why |
| --- | --- | --- |
| Split hero with eyebrow, signature, orbit lines and a separate receipt | Centred headline, one supporting sentence, one CTA and phone/QR illustration | Let the product lead without simultaneous competing messages |
| Controls stretched across the page with several labels | Compact chapter selector directly below the product | Keep explanation adjacent to the visual it controls |
| Photo caption, eyebrow and paragraph repeated the same benefit | One centred benefit above an uninterrupted photograph | Separate reading from looking |
| Three repeated audience links after the diagram | One focused opportunity section | Guest and restaurant paths already have clear entry points |
| Uneven page introductions | Shared centred headings, constrained copy and responsive spacing | Consistent rhythm across product, guest, restaurant and investor pages |

Hero copy now enters as one container (600ms fade/rise); the theatre retains its separate 600ms fade. Removed the supporting receipt and decorative orbits. Chapter transitions, manual controls, keyboard shortcuts and reduced-motion behavior remain intact. Section spacing scales from 80px on mobile to 144px on desktop.

Validation: 26 frontend tests and the static Vercel build pass. Browser checks covered the homepage at 320, 390, 768 and desktop widths; guest and restaurant layouts at 390; and opportunity layout at 320. Verified chapter selection, mobile navigation, a R175 order, half payment plus 10% tip (R96.25), and the matching restaurant ticket through Preparing to Ready. No horizontal overflow in the inspected layouts.

# PlateShare TA Meeting: Week 4

**Date:** 11/19/2026 (Thursday lab, before fall break)
**Team:** Section 014, Team 01 (Kalshi)
**Attendees:** Russell Mazeika, Justin Rhee, Hamza Hmimy, Jeramiah Mendoza, Yabe Beneberu, Yonas Hiluf, Zhihao Lyu (TA)

## Summary

We showed the project's state before fall break. All major features are built, and only extra credit and Ice Box features remain. Zhihao agreed the UI would benefit from animations and a style that fits the concept. The TA liked our placeholder photos but suggested more specific ones, because most dessert recipes shared the same image. The photos did not need to be perfect, but recipe-specific images would make the site look more finished.

## Decisions made

- Overhaul the UI over break with a more modern style and animations between pages.
- Replace shared placeholder photos with photos that match each recipe.
- Justin owns the repository documentation and the README.
- Instacart is the shopping-cart target, because it was the only platform with a public API and documentation.

## Alternatives discussed

- **Shopping cart provider:** Whole Foods, DoorDash and Uber Eats (raised in Week 3) or Instacart. Instacart was chosen because it has a public API.
- **Visual style:** keep the white and green theme, or move to a monochrome style with a modern rustic font (Yabe's proposal). The final site keeps a forest-green light theme and uses a black-and-white dark theme.
- **Recipe photos:** keep the generic placeholder photos, or match photos from sites that already publish photos of each dish (Jeramiah's approach).
- **Pantry input:** type ingredients by hand, or let AI read a photo of the kitchen (Hamza's idea, later built as the AI fridge scan).

## Follow-up items

| Owner | Follow-up |
|---|---|
| Russell | Build the shopping cart with the Instacart API. Russell also holds the meeting minutes from the whole semester. |
| Justin | Review the extra-credit requirements and document the repository and codebase setup in the README. |
| Yonas | UI fixes: rounded button borders and animations between pages. |
| Hamza | The AI photo feature: analyze a kitchen photo, match the items to ingredients, and avoid buying what the user already has. |
| Yabe | Fix the UI errors found and apply the more modern style across all pages over break. |
| Jeramiah | Find and load an accurate photo for each recipe in the database, based on its title and description. |

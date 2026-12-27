// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
const launch = "connected-launch";
const delivery = "rtl-delivery";
export const exportName = "export/web-desktop-desktop-1920-locale-en.frame-gallery-web.png";

function task(id, prompt, changes, example = launch, prepare) {
  return { id, prompt, changes, example, prepare };
}

function addGerman(project) {
  const { screens } = project.layouts[0];
  const german = globalThis.structuredClone(screens.slice(0, 3));
  for (const screen of german) {
    screen.id += "-de";
    screen.locale = "de";
    for (const element of screen.elements) {
      element.id += "-de";
      for (const child of element.children ?? []) child.id += "-de";
    }
  }
  screens.push(...german);
}

export const tasks = [
  task("german-titles", "Replace only the German iPhone headings in deck order with “Versand”, “Sparen” and “Ordnung”.", {
    "headline-de.content": "Versand",
    "save-fast-headline-de.content": "Sparen",
    "organized-headline-de.content": "Ordnung",
  }, launch, addGerman),
  task("german-body", "Translate only the support line under the German Save fast heading to “In Sekunden versenden”.", {
    "save-fast-support-de.content": "In Sekunden versenden",
  }, launch, addGerman),
  task("repair-rtl", "The Arabic screens were accidentally switched to LTR. Restore RTL across the Arabic locale and right-align its title and body.", {
    "arabic-rtl.direction": "rtl", "arabic-connected.direction": "rtl",
    "rtl-title.align": "right", "rtl-body.align": "right",
  }, delivery, project => {
    for (const screen of project.layouts[0].screens.filter(screen => screen.locale === "ar")) {
      screen.direction = "ltr";
      for (const element of screen.elements.filter(element => element.type === "text")) element.align = "left";
    }
  }),
  task("arabic-order", "Update the Arabic order status to “الطلب #452 جاهز (5 عناصر)” only in the RTL version.", {
    "rtl-body.content": "الطلب #452 جاهز (5 عناصر)",
  }, delivery),
  task("delivery-window", "Change the delivery promise from 24 to 12 hours in both Arabic script titles, including the LTR baseline.", {
    "ltr-title.content": "اطلب الآن — التوصيل خلال 12 ساعة!",
    "rtl-title.content": "اطلب الآن — التوصيل خلال 12 ساعة!",
  }, delivery),
  task("proof-cards", "Match both connected proof cards to brand teal #0F766E. Keep their star icons white.", {
    "rtl-connected-card.fill": "#0F766E", "ltr-connected-card.fill": "#0F766E",
  }, delivery),
  task("rtl-star", "Increase the stroke width of the star inside the RTL proof group to 6.", {
    "rtl-connected-star.strokeWidth": 6,
  }, delivery),
  task("protect-groups", "Lock both connected proof groups against accidental movement, retaining editable children.", {
    "ltr-connected-proof.locked": true, "rtl-connected-proof.locked": true,
  }, delivery),
  task("locale-sparkles", "Hide the sparkles on both second screens without deleting them.", {
    "arabic-connected-sparkles.visible": false, "english-connected-sparkles.visible": false,
  }, delivery),
  task("launch-name", "Rename the project to “Courier Launch” and its default layout to “Spring campaign”.", {
    "meta.name": "Courier Launch", "default.name": "Spring campaign",
  }),
  task("web-label", "Rename the web gallery screen to “Desktop preview” in the editor.", {
    "frame-gallery-web.name": "Desktop preview",
  }),
  task("hero-copy", "Set the hero heading to “Send it” and the supporting line to “Track every parcel”.", {
    "headline.content": "Send it", "hero-support.content": "Track every parcel",
  }),
  task("rating-refresh", "Refresh the rating badge to read “4.8 • 15K ratings” with a #FCD34D star.", {
    "save-fast-rating-copy.content": "4.8 • 15K ratings", "save-fast-rating-star.color": "#FCD34D",
  }),
  task("badge-contrast", "Use a black rating badge background (#000000) and remove its rounding.", {
    "save-fast-rating-background.fill": "#000000", "save-fast-rating-background.radius": 0,
  }),
  task("gallery-copy", "Shorten the Android and web headings to “Pick a phone” and “On desktop” respectively.", {
    "android-gallery-headline.content": "Pick a phone", "web-gallery-headline.content": "On desktop",
  }),
  task("hero-gradient", "Rotate the hero background gradient to 90 degrees and set its end color to #312E81.", {
    "hero.background.angle": 90, "hero.background.to": "#312E81",
  }),
  task("orbit-stroke", "Give the left hero orbit a 3-unit white (#FFFFFF) border.", {
    "hero-orbit-left.stroke.width": 3, "hero-orbit-left.stroke.color": "#FFFFFF",
  }),
  task("orbit-opacity", "Fade both hero orbits to 40% opacity.", {
    "hero-orbit-left.opacity": 0.4, "hero-orbit-right.opacity": 0.4,
  }),
  task("hide-decoration", "Hide the image crossing the hero boundary while preserving its crop for later.", {
    "hero-connected-image.visible": false,
  }),
  task("reframe-image", "Center the connected decorative image crop at 50% on both axes with 1.1× zoom.", {
    "hero-connected-image.crop.x": 0.5, "hero-connected-image.crop.zoom": 1.1,
  }),
  task("dashboard-reset", "Straighten the shipment dashboard and remove all corner rounding.", {
    "organized-dashboard.rotation": 0, "organized-dashboard.cornerRadius": 0,
  }),
  task("dashboard-crop", "Recenter the shipment dashboard crop at (0.5, 0.5) and reset zoom to 1.", {
    "organized-dashboard.crop.x": 0.5, "organized-dashboard.crop.y": 0.5, "organized-dashboard.crop.zoom": 1,
  }),
  task("phone-fit", "Show the complete capture inside the hero phone by setting fit to contain.", {
    "hero-device.fit": "contain",
  }),
  task("light-phone", "Switch the modern dark Android frame to the phone-modern-light preset.", {
    "android-gallery-modern.deviceType": "phone-modern-light",
  }),
  task("minimal-browser", "Use the browser-minimal preset for the classic web browser frame.", {
    "web-gallery-classic-browser.deviceType": "browser-minimal",
  }),
  task("dark-laptop", "Switch the silver laptop to laptop-dark and rename that layer to “Dark laptop”.", {
    "web-gallery-silver-laptop.deviceType": "laptop-dark", "web-gallery-silver-laptop.name": "Dark laptop",
  }),
  task("sparkle-position", "Place the organized sparkles at x=460, y=300 and remove their tilt.", {
    "organized-sparkles.x": 460, "organized-sparkles.y": 300, "organized-sparkles.rotation": 0,
  }),
  task("iphone-headings", "Set only the three iPhone heading colors to #FDE68A.", {
    "headline.color": "#FDE68A", "save-fast-headline.color": "#FDE68A", "organized-headline.color": "#FDE68A",
  }),
  task("isolated-layout", "Switch the default layout to isolated mode so neighboring artwork stops bleeding across crops.", {
    "default.mode": "isolated",
  }),
  task("resume-export", "An export was canceled before it wrote the web gallery. Export just frame-gallery-web at desktop-1920 into export/ with the standard single-screen filename. Preserve the existing review notes.", {}),
];

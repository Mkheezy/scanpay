// Preserve shared chapter links from the original stakeholder presentation.
if (
  (location.pathname === "/" || location.pathname.endsWith("/index.html")) &&
  ["opportunity", "experience", "operations", "business", "pilot"].includes(
    location.hash.slice(1),
  )
)
  location.replace("/presentation.html" + location.hash);
import {
  menu,
  money,
  totalOrder,
  splitBill,
  calculateScenario,
  validOrder,
} from "./model.mjs";
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
const ease = "cubic-bezier(.23,1,.32,1)";
let keyboard = false;
document.addEventListener("keydown", () => {
  keyboard = true;
  document.body.classList.add("keyboard-mode");
});
document.addEventListener("pointerdown", () => {
  keyboard = false;
  document.body.classList.remove("keyboard-mode");
});
function animateIn(el, dy = 8, duration = 240) {
  if (!el) return;
  el.getAnimations().forEach((a) => a.cancel());
  el.animate(
    reduce.matches || keyboard
      ? [{ opacity: 0.7 }, { opacity: 1 }]
      : [
          { opacity: 0, transform: `translateY(${dy}px)` },
          { opacity: 1, transform: "translateY(0)" },
        ],
    { duration: keyboard ? 0 : reduce.matches ? 120 : duration, easing: ease },
  );
}
$$("[data-year]").forEach((e) => (e.textContent = new Date().getFullYear()));
const dialog = $("#navDialog"),
  open = $("#menuOpen");
open.addEventListener("click", () => {
  dialog.showModal();
  open.setAttribute("aria-expanded", "true");
  if (!keyboard && !reduce.matches)
    dialog.animate(
      [
        { opacity: 0, transform: "scale(.97)" },
        { opacity: 1, transform: "scale(1)" },
      ],
      { duration: 200, easing: ease },
    );
});
$("#menuClose").addEventListener("click", () => dialog.close());
dialog.addEventListener("close", () =>
  open.setAttribute("aria-expanded", "false"),
);
dialog.addEventListener("click", (e) => {
  if (e.target === dialog) {
    const r = dialog.getBoundingClientRect();
    if (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    )
      dialog.close();
  }
});
const revealObserver = new IntersectionObserver(
  (entries) =>
    entries.forEach((e) => {
      if (e.isIntersecting) {
        if (!reduce.matches) animateIn(e.target, 12, 500);
        revealObserver.unobserve(e.target);
      }
    }),
  { threshold: 0.12 },
);
$$(".reveal").forEach((el) => revealObserver.observe(el));
const tick =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>';
const hero = $("#theatre");
if (hero) {
  const screens = [
    $("#heroScreen").innerHTML,
    '<span class="screen-kicker">Something you’ll love</span><h3>Good food.<br>Your pace.</h3><div class="screen-menu-item"><img class="screen-food" src="assets/burger.jpg" alt=""><div>House burger<small>R145.00</small></div></div><div class="screen-menu-item"><img class="screen-food" src="assets/salad.jpg" alt=""><div>Harvest bowl<small>R125.00</small></div></div><div class="screen-menu-item"><img class="screen-food" src="assets/water.jpg" alt=""><div>Sparkling water<small>R30.00</small></div></div><div class="screen-row"><span>Sample order</span><strong>Table 12</strong></div><div class="screen-button">Review your order</div>',
    '<span class="screen-kicker">Keep it simple</span><h3>Good company.<br>Your share.</h3><div class="screen-price">R175.00</div><p class="screen-small">Your half of a R350.00 bill.</p><div class="screen-options"><span>Full</span><span class="selected">Half</span><span>Quarter</span></div><div class="screen-art"><span class="halo halo-one"></span><span class="halo halo-two"></span><img src="assets/kelzi.svg" class="screen-mark" alt=""></div><div class="screen-button">Settle your share</div>',
    `<span class="screen-kicker">A lovely way to finish</span><h3>All settled.<br>Stay a little.</h3><div class="screen-success">${tick}</div><div class="screen-price" style="font-size:32px;text-align:center">R175.00</div><p class="screen-small" style="text-align:center">Simulated payment complete</p><div class="screen-row"><span>Table 12</span><strong>Share settled</strong></div><div class="screen-button">View your receipt</div>`,
  ];
  const titles = [
    "You’re connected.",
    "Order received.",
    "Everyone’s included.",
    "A clear goodbye.",
  ];
  const descriptions = [
    "The menu, your order and your bill. All from your table.",
    "A clear handover from the guest to the restaurant team.",
    "Choose a share and an optional tip. See the total first.",
    "A confirmation for the guest. A record for the team.",
  ];
  const captions = [
    "One scan opens your table’s experience. No app to download.",
    "Browse the menu and send a sample order to the restaurant.",
    "Choose your portion of the bill and an optional tip.",
    "Explore a simulated payment and a clear confirmation.",
  ];
  const statuses = ["Ready", "Received", "R175.00", "Share settled"];
  const tabs = $$("[data-chapter-button]"),
    toggle = $("#motionToggle");
  let chapter = 0,
    timer = null,
    paused = reduce.matches,
    inView = true;
  function refreshMotion() {
    clearInterval(timer);
    timer = null;
    const stopped = paused || reduce.matches || document.hidden || !inView;
    document.body.classList.toggle("motion-paused", stopped);
    toggle.textContent = reduce.matches
      ? "Next chapter"
      : paused
        ? "Play story"
        : "Pause motion";
    toggle.setAttribute("aria-pressed", String(paused || reduce.matches));
    if (!stopped)
      timer = setInterval(() => select((chapter + 1) % 4, false), 4500);
  }
  function select(index, manual) {
    chapter = index;
    if (manual) paused = true;
    hero.dataset.chapter = String(index);
    $("#heroScreen").innerHTML = screens[index];
    $("#receiptTitle").textContent = titles[index];
    $("#receiptBody").textContent = descriptions[index];
    $("#receiptStatus").textContent = statuses[index];
    $("#chapterCaption").textContent = captions[index];
    $("#chapterPanel").setAttribute("aria-labelledby", tabs[index].id);
    tabs.forEach((t, i) => {
      t.setAttribute("aria-selected", String(i === index));
      t.tabIndex = i === index ? 0 : -1;
    });
    animateIn($("#heroScreen"));
    if (manual) refreshMotion();
  }
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => select(i, true));
    tab.addEventListener("keydown", (e) => {
      let next;
      if (e.key === "ArrowRight") next = (i + 1) % 4;
      if (e.key === "ArrowLeft") next = (i + 3) % 4;
      if (e.key === "Home") next = 0;
      if (e.key === "End") next = 3;
      if (next !== undefined) {
        e.preventDefault();
        select(next, true);
        tabs[next].focus();
      }
    });
  });
  toggle.addEventListener("click", () => {
    if (reduce.matches) {
      select((chapter + 1) % 4, true);
      toggle.textContent = "Next chapter";
      return;
    }
    paused = !paused;
    refreshMotion();
  });
  hero.addEventListener("focusin", () => {
    paused = true;
    refreshMotion();
  });
  $(".chapter-dock").addEventListener("focusin", (e) => {
    if (e.target !== toggle) {
      paused = true;
      refreshMotion();
    }
  });
  new IntersectionObserver(
    (entries) => {
      inView = entries[0].isIntersecting;
      refreshMotion();
    },
    { threshold: 0.1 },
  ).observe(hero);
  document.addEventListener("visibilitychange", refreshMotion);
  reduce.addEventListener("change", () => {
    paused = reduce.matches;
    refreshMotion();
  });
  refreshMotion();
  const map = $(".connection-map");
  if (map)
    new IntersectionObserver(
      (entries) => {
        map
          .querySelectorAll("i")
          .forEach(
            (i) =>
              (i.style.animationPlayState =
                entries[0].isIntersecting && !document.hidden && !reduce.matches
                  ? "running"
                  : "paused"),
          );
      },
      { threshold: 0.1 },
    ).observe(map);
}
const KEY = "kelzi-showcase-order-v1";
let sessionOrder = null;
function getOrder() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    return validOrder(saved) ? saved : null;
  } catch {
    return sessionOrder;
  }
}
function saveOrder(order) {
  sessionOrder = order;
  try {
    localStorage.setItem(KEY, JSON.stringify(order));
    return true;
  } catch {
    return false;
  }
}
function displayItems(items) {
  return items
    .map((item) => {
      const product = menu.find((p) => p.id === item.id);
      return `<div class="basket-line"><img class="basket-photo" src="assets/${product.image}" width="44" height="44" alt=""><div>${item.qty} × ${product.name}</div><strong>${money(product.price * item.qty)}</strong></div>`;
    })
    .join("");
}
if ($("#menuItems")) {
  let basket = [],
    order = null,
    phase = 0,
    parts = 1,
    tipPercent = 0;
  $("#menuItems").innerHTML = menu
    .map(
      (p) =>
        `<article class="menu-item"><img class="menu-photo" src="assets/${p.image}" alt="${p.alt}" width="140" height="120"><div class="menu-info"><h3>${p.name}</h3><p>${p.description}</p><span>${money(p.price)}</span></div><button class="add-button" data-add="${p.id}" aria-label="Add ${p.name}">+</button></article>`,
    )
    .join("");
  const initialCheckout = $("#checkout").innerHTML;
  function status(text) {
    $("#guestStatus").textContent = text;
  }
  function progress() {
    $$("[data-progress]").forEach((e, i) => {
      e.classList.toggle("current", i === phase);
      if (i === phase) e.setAttribute("aria-current", "step");
      else e.removeAttribute("aria-current");
    });
    $$("[data-add]").forEach((b) => (b.disabled = phase > 0));
  }
  function basketRender() {
    const total = totalOrder(basket);
    $("#basketLines").innerHTML = basket.length
      ? basket
          .map((item) => {
            const p = menu.find((p) => p.id === item.id);
            return `<div class="basket-line"><img class="basket-photo" src="assets/${p.image}" width="44" height="44" alt=""><div>${p.name}<small>Quantity ${item.qty}</small></div><strong>${money(p.price * item.qty)}</strong><button class="remove" data-remove="${p.id}" aria-label="Remove one ${p.name}">−</button></div>`;
          })
          .join("")
      : '<p class="basket-empty">Your next good meal starts here.</p>';
    $("#orderTotal").textContent = money(total);
    $("#placeOrder").disabled = !basket.length;
    $("#checkout>.muted").textContent = basket.length
      ? "Everything look good? Send this sample order."
      : "Add something from the menu to begin.";
    $$("[data-remove]").forEach((b) =>
      b.addEventListener("click", () => {
        const item = basket.find((x) => x.id === b.dataset.remove);
        item.qty--;
        basket = basket.filter((x) => x.qty > 0);
        basketRender();
        status("Your basket has been updated.");
      }),
    );
  }
  $$("[data-add]").forEach((button) =>
    button.addEventListener("click", () => {
      if (phase) return;
      const product = menu.find((p) => p.id === button.dataset.add);
      const found = basket.find((i) => i.id === product.id);
      if (found?.qty === 20) {
        status("Maximum 20 of each item in this sample.");
        return;
      }
      if (found) found.qty++;
      else basket.push({ id: product.id, qty: 1 });
      basketRender();
      status(product.name + " added to your order.");
      if (!keyboard) animateIn($("#orderTotal"), 4, 160);
    }),
  );
  function place() {
    if (!basket.length) return;
    order = { items: basket.map((i) => ({ ...i })), stage: 0, paid: false };
    const persisted = saveOrder(order);
    phase = 1;
    progress();
    checkoutRender();
    status(
      persisted
        ? "Demo order received. You can follow it in the restaurant view."
        : "Demo order received. Browser storage is unavailable; it will stay on this page.",
    );
    $("#checkout h2").focus();
  }
  function checkoutRender() {
    const total = totalOrder(order.items);
    $("#checkout").innerHTML =
      `<span class="eyebrow">Demo order received · Table 12</span><h2 id="basketTitle" tabindex="-1">Make it your share.</h2><div class="payment-total" id="paymentTotal"></div><p class="small muted" id="shareDescription"></p><fieldset class="checkout-field"><legend>Choose your share</legend><div class="segmented">${[
        [1, "Full bill"],
        [2, "Half"],
        [4, "Quarter"],
      ]
        .map(
          ([n, label]) =>
            `<button data-parts="${n}" aria-pressed="${n === parts}">${label}</button>`,
        )
        .join(
          "",
        )}</div></fieldset><fieldset class="checkout-field"><legend>Leave a tip · optional</legend><div class="segmented">${[0, 10, 15].map((n) => `<button data-tip="${n}" aria-pressed="${n === tipPercent}">${n ? n + "%" : "No tip"}</button>`).join("")}</div></fieldset><div class="screen-row" style="font-size:.85rem"><span>Included tip</span><strong id="tipAmount"></strong></div><button class="button wide" id="payShare">Simulate payment</button>`;
    function update() {
      const value = splitBill(total, parts, tipPercent);
      $("#paymentTotal").textContent = money(value.total);
      $("#shareDescription").textContent =
        (parts === 1 ? "Full bill" : parts === 2 ? "Half" : "Quarter") +
        " of " +
        money(total) +
        ". " +
        (tipPercent ? tipPercent + "% tip included." : "No tip added.");
      $("#tipAmount").textContent = money(value.tip);
      $$("[data-parts]").forEach((b) =>
        b.setAttribute(
          "aria-pressed",
          String(Number(b.dataset.parts) === parts),
        ),
      );
      $$("[data-tip]").forEach((b) =>
        b.setAttribute(
          "aria-pressed",
          String(Number(b.dataset.tip) === tipPercent),
        ),
      );
    }
    $$("[data-parts]").forEach((b) =>
      b.addEventListener("click", () => {
        parts = Number(b.dataset.parts);
        update();
      }),
    );
    $$("[data-tip]").forEach((b) =>
      b.addEventListener("click", () => {
        tipPercent = Number(b.dataset.tip);
        update();
      }),
    );
    $("#payShare").addEventListener("click", () => {
      const current = getOrder();
      if (
        current &&
        JSON.stringify(current.items) === JSON.stringify(order.items)
      )
        order.stage = current.stage;
      order.paid = true;
      order.payment = { parts, tipPercent };
      saveOrder(order);
      phase = 2;
      progress();
      const value = splitBill(total, parts, tipPercent);
      $("#checkout").innerHTML =
        `<div class="success-orbit">${tick}</div><span class="eyebrow">Simulated payment complete</span><h2 id="basketTitle" tabindex="-1">Your share.<br>All settled.</h2><div class="payment-total">${money(value.total)}</div><p class="muted small">Including ${money(value.tip)} tip.</p><div class="basket-lines" style="margin-top:25px">${displayItems(order.items)}</div><div class="total-row"><span>Table balance before further tips</span><strong>${money(value.remaining)}</strong></div><a class="button wide" href="restaurants.html">See the restaurant view</a>`;
      animateIn($("#checkout"));
      status("Your simulated payment is complete. No money has moved.");
      $("#checkout h2").focus();
    });
    update();
    animateIn($("#checkout"));
  }
  function bindPlace() {
    $("#placeOrder").addEventListener("click", place);
  }
  bindPlace();
  basketRender();
  $("#restart").addEventListener("click", () => {
    basket = [];
    order = null;
    phase = 0;
    parts = 1;
    tipPercent = 0;
    $("#checkout").innerHTML = initialCheckout;
    bindPlace();
    basketRender();
    progress();
    status("Ready for a new sample order.");
  });
}
if ($("#ticketItems")) {
  let order = getOrder() || {
    items: [
      { id: "burger", qty: 1 },
      { id: "water", qty: 1 },
    ],
    stage: 0,
    paid: false,
  };
  function render() {
    const labels = ["Received", "Preparing", "Ready"];
    $("#ticketState").textContent = labels[order.stage];
    $("#ticketItems").innerHTML =
      displayItems(order.items) +
      `<div class="total-row"><span>Order total</span><strong>${money(totalOrder(order.items))}</strong></div><p class="small muted">Payment: ${order.paid ? "a guest share has been settled in the simulation." : "not yet simulated."}</p>`;
    $$("[data-ticket-step]").forEach((e, i) =>
      e.classList.toggle("current", i === order.stage),
    );
    $("#advanceTicket").textContent = [
      "Start preparing",
      "Mark ready",
      "Ready for the guest",
    ][order.stage];
    $("#advanceTicket").disabled = order.stage === 2;
  }
  $("#advanceTicket").addEventListener("click", () => {
    if (order.stage >= 2) return;
    order.stage++;
    saveOrder(order);
    render();
    animateIn($("#ticketState"), 4, 160);
    $("#ticketFeedback").textContent =
      order.stage === 1
        ? "The sample order is now being prepared."
        : "The sample order is ready. Your team can take it to the table.";
  });
  $("#resetTicket").addEventListener("click", () => {
    order.stage = 0;
    saveOrder(order);
    render();
    $("#ticketFeedback").textContent = "Sample ticket reset to received.";
  });
  addEventListener("storage", (e) => {
    if (e.key === KEY) {
      const latest = getOrder();
      if (latest) {
        order = latest;
        render();
        $("#ticketFeedback").textContent =
          "Updated from the guest experience in this browser.";
      }
    }
  });
  render();
}
if ($("#covers")) {
  function update() {
    const covers = Number($("#covers").value),
      adoption = Number($("#adoption").value),
      minutes = Number($("#minutes").value),
      result = calculateScenario(covers, adoption, minutes);
    $("#coversValue").textContent = covers;
    $("#adoptionValue").textContent = adoption + "%";
    $("#minutesValue").textContent = minutes + " min";
    $("#hoursResult").innerHTML =
      result.hours.toFixed(1) + " <small>hours</small>";
    $("#guestsResult").textContent = Number(result.participating.toFixed(1));
    $("#minutesResult").textContent = Number(result.minutes.toFixed(1));
    $$(".time-bars i").forEach(
      (bar, i) =>
        (bar.style.transform = `scaleY(${Math.min(1, 0.12 + result.hours / 200) * (0.65 + (i % 7) / 20)})`),
    );
  }
  ["covers", "adoption", "minutes"].forEach((id) =>
    $("#" + id).addEventListener("input", update),
  );
  update();
}
document.addEventListener("visibilitychange", () =>
  document.body.classList.toggle("document-hidden", document.hidden),
);

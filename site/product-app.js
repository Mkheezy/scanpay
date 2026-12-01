const $ = (s) => document.querySelector(s),
  main = $("#main"),
  dialog = $("#editor");
const code = new URLSearchParams(location.search).get("table");
const money = (c) =>
  new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR" }).format(
    c / 100,
  );
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const statusName = (s) =>
  ({
    RECEIVED: "Received",
    PREPARING: "Preparing",
    READY: "Ready",
    SERVED: "Served",
    CANCELLED: "Cancelled",
    PAID: "Paid at venue",
  })[s] || s;
let view = "orders",
  data,
  guestData,
  busy = false,
  cart = {},
  history = false,
  register = false,
  poll;
const pendingKey = "kelzi-product-pending:" + code;
function notice(message, error = false) {
  const n = $("#notice");
  n.textContent = message;
  n.classList.toggle("error", error);
  n.hidden = !message;
}
async function api(route, body, key) {
  const r = await fetch("/api/product?route=" + encodeURIComponent(route), {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Kelzi": "1",
      ...(code ? { "X-Kelzi-Table": code } : {}),
      ...(key ? { "Idempotency-Key": key } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  let result;
  try {
    result = await r.json();
  } catch {
    throw Error("Kelzi is unavailable. Please try again shortly.");
  }
  if (!r.ok) {
    const e = Error(result.message || "Please try again.");
    e.code = result.code;
    e.status = r.status;
    throw e;
  }
  return result;
}
function image(item) {
  return item.image
    ? `<img class="food ${esc(item.image)}" src="assets/${item.image === "salad" ? "salad" : item.image}.jpg" alt="${esc(item.name)}">`
    : '<div class="food food-placeholder"><img src="assets/kelzi.svg" alt=""></div>';
}
function field(label, name, type = "text", value = "", extra = "") {
  return `<div class="field"><label for="${name}">${label}</label><input id="${name}" name="${name}" type="${type}" value="${esc(value)}" ${extra}></div>`;
}
function openDialog(title, body) {
  dialog.innerHTML = `<div class="dialog-head"><h2 id="editorTitle">${title}</h2><button type="button" aria-label="Close dialog" data-close>×</button></div>${body}`;
  dialog.showModal();
  dialog.querySelector("[data-close]").onclick = () => dialog.close();
}
function formAction(form, fn) {
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    form.querySelector(".form-error")?.remove();
    const button = form.querySelector("[type=submit]");
    button.disabled = true;
    try {
      await fn(new FormData(form));
    } catch (err) {
      let error = form.querySelector(".form-error");
      if (!error) {
        error = document.createElement("p");
        error.className = "form-error";
        error.setAttribute("role", "alert");
        form.append(error);
      }
      error.textContent = err.message;
    } finally {
      busy = false;
      if (button.isConnected)
        button.disabled =
          button.id === "submitOrder" &&
          !Object.keys(cart).length &&
          !sessionStorage.getItem(pendingKey);
    }
  };
}
function auth() {
  clearInterval(poll);
  $("#accountActions").innerHTML = '<a class="text-link" href="/">Website</a>';
  main.innerHTML = `<div class="auth-layout"><section class="auth-story"><p class="eyebrow">Kelzi for restaurants</p><h1>A calmer service.<br>A connected team.</h1><p>Your menu, your tables and every order. Together in one place.</p><img src="assets/service.jpg" alt="A server welcoming guests"></section><section class="auth-panel panel glass"><h2>${register ? "Welcome to Kelzi." : "Welcome back."}</h2><form id="authForm">${register ? field("Restaurant name", "venue", "text", "", 'required maxlength="100" autocomplete="organization"') : ""}${field("Email address", "email", "email", "", 'required autocomplete="username" maxlength="254"')}${field("Password", "password", "password", "", `required ${register ? 'minlength="12"' : ""} maxlength="128" autocomplete="${register ? "new-password" : "current-password"}"`)}${register ? field("Onboarding code", "onboardingKey", "text", "", 'autocomplete="off"') + '<p class="form-hint">Use at least 12 characters for your password. Enter the onboarding code provided by Groundwork.</p>' : ""}<button class="wide" type="submit">${register ? "Create restaurant" : "Sign in"}</button></form><button class="auth-switch ghost" id="authSwitch">${register ? "Already have an account? Sign in" : "Set up your restaurant"}</button></section></div>`;
  $("#authSwitch").onclick = () => {
    register = !register;
    auth();
  };
  formAction($("#authForm"), async (f) => {
    await api(
      register ? "/auth/register" : "/auth/login",
      Object.fromEntries(f),
    );
    notice("");
    await loadMerchant();
  });
}
async function loadMerchant() {
  data = await api("/merchant");
  renderMerchant();
  clearInterval(poll);
  poll = setInterval(async () => {
    if (busy || document.hidden || dialog.open) return;
    try {
      data = await api("/merchant");
      if (view === "orders" && !main.contains(document.activeElement))
        renderWorkspace();
    } catch (e) {
      if (e.status === 401) {
        notice("Your session ended. Please sign in again.");
        auth();
      } else notice("Updates paused. " + e.message, true);
    }
  }, 6000);
}
function renderMerchant() {
  const u = data.account;
  $("#accountActions").innerHTML =
    `<span class="account-email">${esc(u.email)}</span><button id="logout" class="ghost">Sign out</button>`;
  $("#logout").onclick = async () => {
    try {
      await api("/auth/logout", {});
      notice("");
      auth();
    } catch (e) {
      notice(e.message, true);
    }
  };
  main.innerHTML = `<section class="intro"><div><p class="eyebrow">Your restaurant</p><h1>${esc(u.venue_name)}</h1><p>Orders received here go to your team. ${data.payments?.mode === "live" && data.payments.enabled ? "Guests can pay securely from their phones." : "Collect payment at the venue."}</p></div><button id="refresh" class="ghost">Refresh</button></section><nav class="tabs" role="tablist" aria-label="Restaurant workspace"><button role="tab" data-view="orders" aria-selected="${view === "orders"}">Orders</button><button role="tab" data-view="menu" aria-selected="${view === "menu"}">Menu</button><button role="tab" data-view="tables" aria-selected="${view === "tables"}">Tables</button><button role="tab" data-view="payments" aria-selected="${view === "payments"}">Payments</button></nav><section id="workspace"></section>`;
  main.querySelectorAll("[data-view]").forEach(
    (b) =>
      (b.onclick = () => {
        view = b.dataset.view;
        renderMerchant();
      }),
  );
  $("#refresh").onclick = async () => {
    try {
      await loadMerchant();
      notice("Up to date.");
    } catch (e) {
      notice(e.message, true);
    }
  };
  renderWorkspace();
}
function paymentControls(order, staff) {
  if (order.paid_at || order.status === "CANCELLED") return "";
  const p = order.payment;
  if (p?.status === "REVIEW")
    return '<p class="small payment-message">Payment needs review. Please ask the restaurant manager before paying again.</p>';
  if (p?.status === "SUCCEEDED")
    return '<p class="small payment-message">Test payment confirmed. No money was collected; please settle with your server.</p>';
  if (p)
    return `<div class="payment-actions"><p class="small muted">${p.mode === "test" ? "Test checkout · " : ""}${p.status === "FAILED" ? "Payment was not completed. Please ask your server before paying again." : "Waiting for payment confirmation. Don’t pay twice."}</p>${!staff && p.status === "READY" && checkoutUrl(p.checkoutUrl) ? `<a class="text-link" href="${esc(p.checkoutUrl)}">Continue secure checkout</a>` : ""}<button class="ghost" data-payment-check="${esc(p.id)}">Check payment status</button>${!staff && p.status === "INITIALIZING" && guestData.payments?.enabled ? `<button class="ghost" data-checkout="${esc(order.id)}">Retry checkout setup</button>` : ""}</div>`;
  return !staff && order.status === "SERVED" && guestData.payments?.enabled
    ? `<div class="payment-actions"><button data-checkout="${esc(order.id)}">${guestData.payments.mode === "test" ? "Test checkout" : "Pay " + money(order.total_cents)}</button><p class="small muted">Secure checkout by Paystack${guestData.payments.mode === "test" ? " · No money collected" : ""}</p></div>`
    : "";
}
function checkoutUrl(value) {
  try {
    const u = new URL(value);
    return (
      u.protocol === "https:" &&
      u.hostname === "checkout.paystack.com" &&
      !u.username &&
      !u.password
    );
  } catch {
    return false;
  }
}
function bindPaymentActions(container, staff) {
  container
    .querySelectorAll("[data-payment-check]")
    .forEach(
      (b) => (b.onclick = () => checkPayment(b.dataset.paymentCheck, staff)),
    );
  container.querySelectorAll("[data-checkout]").forEach(
    (b) =>
      (b.onclick = () => {
        const order = guestData.orders.find((o) => o.id === b.dataset.checkout);
        openDialog(
          "Pay for your order",
          `<p>${money(order.total_cents)} · ${guestData.payments.mode === "test" ? "Test mode. No money will be collected." : "You’ll continue to Paystack’s secure checkout."}</p><form id="paymentForm">${field("Receipt email", "email", "email", "", 'required autocomplete="email" maxlength="254"')}<button class="wide" type="submit">Continue to secure checkout</button><p class="form-hint">Your card details are entered with Paystack, never in Kelzi.</p></form>`,
        );
        formAction($("#paymentForm"), async (f) => {
          const result = await api("/guest/orders/" + order.id + "/checkout", {
            email: f.get("email"),
          });
          if (result.checkoutUrl && checkoutUrl(result.checkoutUrl))
            location.assign(result.checkoutUrl);
          else {
            dialog.close();
            await loadGuest();
            notice("Check the payment status below before trying again.");
          }
        });
      }),
  );
}
async function checkPayment(id, staff) {
  if (busy) return;
  busy = true;
  try {
    const result = await api(
      (staff ? "/merchant" : "/guest") + "/payments/" + id + "/check",
      {},
    );
    if (staff) await loadMerchant();
    else {
      guestData = await api("/guest");
      renderHistory();
    }
    notice(
      result.status === "SUCCEEDED"
        ? result.mode === "test"
          ? "Test payment confirmed. No money was collected."
          : "Payment confirmed. Thank you."
        : result.status === "FAILED"
          ? "Payment was not completed. Please ask your server."
          : result.status === "REVIEW"
            ? "Payment needs review. Please ask the restaurant manager."
            : "Payment is still awaiting confirmation. Please don’t pay again.",
    );
  } catch (e) {
    notice(e.message, true);
  } finally {
    busy = false;
  }
}
function orderCard(o, staff) {
  const actions = {
    RECEIVED: ["PREPARING", "Start preparing"],
    PREPARING: ["READY", "Mark ready"],
    READY: ["SERVED", "Mark served"],
    SERVED: ["PAID", "Record payment"],
  };
  const pending =
    o.payment && ["INITIALIZING", "READY", "REVIEW"].includes(o.payment.status);
  const next =
    !o.paid_at && !(pending && o.status === "SERVED") && actions[o.status];
  return `<article class="ticket panel"><div class="ticket-head"><div><h3>${staff ? "Table " + esc(o.table_label) : "Your order"}</h3><small>${new Date(Number(o.created_at)).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit" })} · ${esc(o.id.slice(0, 6).toUpperCase())}</small></div><span class="status ${o.paid_at ? "PAID" : o.status}">${o.paid_at ? (o.payment_method === "paystack" ? "Paid online" : "Paid at venue") : statusName(o.status)}</span></div><ul class="ticket-lines">${o.lines.map((l) => `<li><span>${l.quantity} × ${esc(l.name)}</span><strong>${money(l.price_cents * l.quantity)}</strong></li>`).join("")}</ul>${o.note ? `<p class="ticket-note">${esc(o.note)}</p>` : ""}${o.cancel_reason ? `<p class="ticket-note">Cancelled: ${esc(o.cancel_reason)}</p>` : ""}<div class="ticket-total"><span>Total</span><strong>${money(o.total_cents)}</strong></div>${staff ? `<div class="ticket-actions">${next ? `<button data-order="${o.id}" data-action="${next[0]}">${next[1]}</button>` : ""}${["RECEIVED", "PREPARING"].includes(o.status) ? `<button class="ghost" data-order="${o.id}" data-action="CANCELLED">Cancel</button>` : ""}</div>` : !o.paid_at && o.status !== "CANCELLED" && !guestData.payments?.enabled && !o.payment ? '<p class="small muted">Please settle with your server at the venue.</p>' : ""}${paymentControls(o, staff)}</article>`;
}
function renderWorkspace() {
  const w = $("#workspace");
  if (view === "orders") {
    const orders = data.orders.filter(
      (o) => history || (!o.paid_at && o.status !== "CANCELLED"),
    );
    w.innerHTML = `<div class="toolbar"><h2>Service queue</h2><label><input type="checkbox" id="history" ${history ? "checked" : ""}>Show recent history</label></div>${orders.length ? `<div class="queue">${orders.map((o) => orderCard(o, true)).join("")}</div>` : `<div class="empty panel"><h3>${data.menu.length && data.tables.length ? "Ready for your next order." : "Let’s get your restaurant ready."}</h3><p>${data.menu.length && data.tables.length ? "New guest orders appear here automatically." : "Add your menu, then create a table and share its QR code."}</p><button id="setup">${data.menu.length ? "Manage tables" : "Add your menu"}</button></div>`}`;
    $("#history").onchange = (e) => {
      history = e.target.checked;
      renderWorkspace();
    };
    if ($("#setup"))
      $("#setup").onclick = () => {
        view = data.menu.length ? "tables" : "menu";
        renderMerchant();
      };
    w.querySelectorAll("[data-order]").forEach(
      (b) => (b.onclick = () => orderAction(b.dataset.order, b.dataset.action)),
    );
  }
  if (view === "payments") {
    const online = data.payments?.enabled,
      test = data.payments?.mode === "test";
    w.innerHTML = `<section class="panel empty"><p class="eyebrow">Payments</p><h2>${online ? (test ? "Test checkout connected." : "Ready to accept payments.") : "Connect online payments."}</h2><p>${online ? (test ? "This restaurant is in test mode. No real money is collected; test confirmations do not settle an order." : "Guests can pay served orders through secure Paystack checkout. Payments are routed to your restaurant’s connected account.") : "Your restaurant needs an approved payment account before guests can pay online. Contact Groundwork to connect your settlement account."}</p><p class="small muted">${online ? "Payment status appears on each order. Check an unresolved online payment before collecting money at the venue." : "You can continue taking orders and recording payments collected at the venue."}</p></section>`;
  }
  bindPaymentActions(w, true);
  if (view === "menu") {
    w.innerHTML = `<div class="toolbar"><h2>Your menu</h2><button id="addItem">Add item</button></div>${data.menu.length ? `<div class="menu-grid">${data.menu.map((i) => `<article class="menu-card panel ${i.available ? "" : "unavailable"}">${image(i)}<div class="copy"><h3>${esc(i.name)}</h3><p>${esc(i.category)} · ${i.available ? "Available" : "Sold out"}</p><strong class="price">${money(i.price_cents)}</strong></div><button class="ghost" data-edit="${i.id}">Edit</button></article>`).join("")}</div>` : '<div class="empty panel"><h3>A menu that’s yours.</h3><p>Add your dishes, prices and availability. Guests will see only the items you make available.</p></div>'}`;
    $("#addItem").onclick = () => editItem();
    w.querySelectorAll("[data-edit]").forEach(
      (b) =>
        (b.onclick = () =>
          editItem(data.menu.find((i) => i.id === b.dataset.edit))),
    );
  }
  if (view === "tables") {
    w.innerHTML = `<div class="toolbar"><h2>Your tables</h2><button id="addTable">Add table</button></div>${data.tables.length ? `<div class="table-grid">${data.tables.map((t) => `<article class="table-card panel"><h3>Table ${esc(t.label)}</h3><p class="muted small">One QR code. Your current menu.</p><div class="links"><a class="text-link" href="/app?table=${t.code}" target="_blank" rel="noopener">Open guest menu</a><a class="text-link" href="/api/product?route=${encodeURIComponent("/tables/" + t.id + "/qr")}">Download QR</a></div><button class="ghost" data-close-table="${t.id}">Start new visit</button></article>`).join("")}</div>` : '<div class="empty panel"><h3>Connect your first table.</h3><p>Create a table to generate its unique QR code. Print it and place it where guests can scan.</p></div>'}`;
    $("#addTable").onclick = () => {
      openDialog(
        "Add a table",
        `<form id="tableForm">${field("Table name or number", "label", "text", "", 'required maxlength="30" placeholder="12 or Patio 1"')}<button class="wide" type="submit">Create table</button></form>`,
      );
      formAction($("#tableForm"), async (f) => {
        await api("/tables", { label: f.get("label") });
        dialog.close();
        await loadMerchant();
        notice("Table created. Its QR code is ready.");
      });
    };
    w.querySelectorAll("[data-close-table]").forEach(
      (b) =>
        (b.onclick = () => {
          const t = data.tables.find((t) => t.id === b.dataset.closeTable);
          openDialog(
            "Start a new visit?",
            `<p class="dialog-copy">This signs out previous guests at Table ${esc(t.label)}. All orders must be served and settled or cancelled first. The printed QR code stays the same.</p><form id="closeForm"><button class="wide" type="submit">Start new visit</button></form>`,
          );
          formAction($("#closeForm"), async () => {
            await api("/tables/" + t.id + "/close", {});
            dialog.close();
            await loadMerchant();
            notice("Table ready for new guests.");
          });
        }),
    );
  }
}
function editItem(item) {
  openDialog(
    item ? "Edit menu item" : "Add a menu item",
    `<form id="itemForm">${field("Item name", "name", "text", item?.name, 'required maxlength="90"')}${field("Description", "description", "text", item?.description, 'maxlength="250"')}<div class="form-row">${field("Category", "category", "text", item?.category || "Food", 'required maxlength="60"')}${field("Price in rand", "price", "text", item ? (item.price_cents / 100).toFixed(2) : "", 'required inputmode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" placeholder="145.00"')}</div><div class="field"><label for="image">Photo</label><select id="image" name="image"><option value="">Kelzi placeholder</option>${["burger", "salad", "water"].map((v) => `<option value="${v}" ${item?.image === v ? "selected" : ""}>${{ burger: "Burger", salad: "Harvest bowl", water: "Water" }[v]} · illustrative photo</option>`).join("")}</select></div><div class="field"><label><input type="checkbox" name="available" ${item?.available !== false ? "checked" : ""}> Available to order</label></div><button class="wide" type="submit">Save item</button></form>`,
  );
  formAction($("#itemForm"), async (f) => {
    await api("/menu" + (item ? "/" + item.id : ""), {
      name: f.get("name"),
      description: f.get("description"),
      category: f.get("category"),
      price_cents: Math.round(Number(f.get("price")) * 100),
      image: f.get("image"),
      available: f.has("available"),
      ...(item ? { version: item.version } : {}),
    });
    dialog.close();
    await loadMerchant();
    notice("Menu updated.");
  });
}
async function orderAction(id, action) {
  const o = data.orders.find((o) => o.id === id);
  const send = async (reason) => {
    await api("/orders/" + id, {
      action,
      version: o.version,
      ...(reason ? { reason } : {}),
    });
    await loadMerchant();
    notice(
      action === "PAID" ? "Payment at the venue recorded." : "Order updated.",
    );
  };
  if (action === "CANCELLED" || action === "PAID") {
    openDialog(
      action === "PAID" ? "Record payment at the venue?" : "Cancel this order?",
      `<p class="dialog-copy">${action === "PAID" ? `Confirm your team has collected ${money(o.total_cents)} for this order. This records the payment; it does not charge a card.` : "This removes the order from the active queue. The guest will see your reason."}</p><form id="orderForm">${action === "CANCELLED" ? field("Reason", "reason", "text", "", 'required minlength="3" maxlength="200"') : ""}<button type="submit" class="wide">${action === "PAID" ? "Payment collected" : "Cancel order"}</button></form>`,
    );
    formAction($("#orderForm"), async (f) => {
      await send(f.get("reason"));
      dialog.close();
    });
  } else {
    if (busy) return;
    busy = true;
    try {
      await send();
    } catch (e) {
      notice(e.message, true);
    } finally {
      busy = false;
    }
  }
}
async function loadGuest() {
  await api("/guest/claim", { code });
  guestData = await api("/guest");
  renderGuest();
  clearInterval(poll);
  poll = setInterval(async () => {
    if (busy || document.hidden) return;
    try {
      const fresh = await api("/guest");
      guestData.orders = fresh.orders;
      renderHistory();
    } catch (e) {
      notice(e.message, true);
      if (e.status === 401) {
        clearInterval(poll);
        $("#submitOrder")?.setAttribute("disabled", "");
      }
    }
  }, 6000);
}
function renderGuest() {
  $("#accountActions").innerHTML = `<span>Table ${esc(guestData.table)}</span>`;
  main.innerHTML = `<section class="guest-heading"><p class="eyebrow">${esc(guestData.venue)} · Table ${esc(guestData.table)}</p><h1>Make yourself<br>at home.</h1><p>Choose what you love. We’ll send your order to the team.<br>${guestData.payments?.enabled ? (guestData.payments.mode === "test" ? "Test checkout is available. No real money is collected." : "Pay securely here once your order is served.") : "Payment is collected at the venue."}</p></section><div class="guest-workspace"><section><div class="guest-menu" id="guestMenu"></div></section><aside class="cart panel glass" id="cart" aria-labelledby="cartTitle"><h2 id="cartTitle">Your order.</h2><div id="cartLines"></div><form id="guestOrderForm"><div class="field"><label for="orderNote">Note for the kitchen · optional</label><textarea id="orderNote" maxlength="300" placeholder="Please tell your server about any allergies."></textarea></div><button class="wide" type="submit" id="submitOrder">Send order</button></form><p class="small muted">Your order is sent to this restaurant. ${guestData.payments?.enabled && guestData.payments.mode === "live" ? "Pay securely from your order once it is served." : "Pay your server at the venue."}</p></aside></div><a class="cart-jump" href="#cart">View your order</a><section class="order-history" id="orderHistory"></section>`;
  renderMenu();
  renderCart();
  renderHistory();
  formAction($("#guestOrderForm"), submitOrder);
  let pending;
  try {
    pending = JSON.parse(sessionStorage.getItem(pendingKey) || "null");
  } catch {}
  if (pending) {
    notice(
      "An earlier order needs confirmation. Use “Check earlier order” before placing another.",
    );
    $("#submitOrder").textContent = "Check earlier order";
    $("#submitOrder").disabled = false;
  }
}
function renderMenu() {
  let category = "";
  $("#guestMenu").innerHTML = guestData.menu.length
    ? guestData.menu
        .map((i) => {
          const title =
            category !== i.category
              ? `<h2 class="category">${esc(i.category)}</h2>`
              : "";
          category = i.category;
          return (
            title +
            `<article class="menu-card">${image(i)}<div class="copy"><h3>${esc(i.name)}</h3><p>${esc(i.description)}</p><span class="price">${money(i.price_cents)}</span></div><button data-add="${i.id}" aria-label="Add ${esc(i.name)}">Add</button></article>`
          );
        })
        .join("")
    : '<div class="empty"><h3>The menu is being prepared.</h3><p>Please ask your server for help.</p></div>';
  main.querySelectorAll("[data-add]").forEach(
    (b) =>
      (b.onclick = () => {
        const item = guestData.menu.find((i) => i.id === b.dataset.add);
        if (!item) return;
        const existing = cart[item.id];
        if (existing && existing.quantity >= 20) return;
        cart[item.id] = { ...item, quantity: (existing?.quantity || 0) + 1 };
        renderCart();
      }),
  );
}
function renderCart() {
  const lines = Object.values(cart),
    total = lines.reduce((a, i) => a + i.price_cents * i.quantity, 0);
  $("#cartLines").innerHTML = lines.length
    ? lines
        .map(
          (i) =>
            `<div class="cart-line"><div>${esc(i.name)}<div class="quantity"><button type="button" data-qty="${i.id}" data-delta="-1" aria-label="Remove one ${esc(i.name)}">−</button><span>${i.quantity}</span><button type="button" data-qty="${i.id}" data-delta="1" aria-label="Add one ${esc(i.name)}">+</button></div></div><strong>${money(i.price_cents * i.quantity)}</strong></div>`,
        )
        .join("") +
      `<div class="cart-total"><span>Total</span><strong>${money(total)}</strong></div>`
    : '<p class="muted small">Add something from the menu to begin.</p><div class="cart-total"><span>Total</span><strong>R0.00</strong></div>';
  $("#submitOrder").disabled = !lines.length;
  main.querySelectorAll("[data-qty]").forEach(
    (b) =>
      (b.onclick = () => {
        const i = cart[b.dataset.qty];
        i.quantity = Math.min(20, i.quantity + Number(b.dataset.delta));
        if (!i.quantity) delete cart[i.id];
        renderCart();
      }),
  );
}
async function submitOrder() {
  let pending;
  try {
    pending = JSON.parse(sessionStorage.getItem(pendingKey) || "null");
  } catch {
    throw Error(
      "Enable session storage before ordering so we can safely retry your order.",
    );
  }
  if (!pending) {
    const items = Object.values(cart);
    if (!items.length) throw Error("Add something from the menu first.");
    pending = {
      key: crypto.randomUUID(),
      body: {
        visitId: guestData.visitId,
        lines: items.map((i) => ({
          itemId: i.id,
          quantity: i.quantity,
          version: i.version,
        })),
        note: $("#orderNote").value,
      },
    };
    sessionStorage.setItem(pendingKey, JSON.stringify(pending));
  }
  try {
    await api("/guest/orders", pending.body, pending.key);
    sessionStorage.removeItem(pendingKey);
    cart = {};
    $("#orderNote").value = "";
    renderCart();
    $("#submitOrder").textContent = "Send order";
    guestData = await api("/guest");
    renderHistory();
    notice("Your order is with the team. You can follow its progress below.");
    $("#orderHistory").scrollIntoView({
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
      block: "start",
    });
  } catch (e) {
    if (e.status && e.status < 500 && e.status !== 429) {
      sessionStorage.removeItem(pendingKey);
      if (e.code === "MENU_CHANGED") {
        guestData = await api("/guest");
        cart = {};
        renderMenu();
        renderCart();
      }
    } else {
      $("#submitOrder").textContent = "Check earlier order";
    }
    throw e;
  }
}
function renderHistory() {
  $("#orderHistory").innerHTML = guestData.orders.length
    ? '<h2>Your orders</h2><div class="queue">' +
      guestData.orders.map((o) => orderCard(o, false)).join("") +
      "</div>"
    : "";
  bindPaymentActions($("#orderHistory"), false);
}
try {
  if (code) {
    await loadGuest();
    const payment = new URLSearchParams(location.search).get("payment");
    if (payment) {
      if (/^[a-f0-9-]{36}$/.test(payment)) await checkPayment(payment, false);
      else
        notice("This payment link is invalid. Please ask your server.", true);
      window.history.replaceState(
        null,
        "",
        "/app?table=" + encodeURIComponent(code),
      );
    }
  } else await loadMerchant();
} catch (e) {
  if (!code && e.status === 401) {
    auth();
  } else {
    main.innerHTML = `<section class="panel empty"><h1>${code ? "Let’s reconnect." : "Kelzi is getting ready."}</h1><p>${esc(e.message)}</p><button id="retry">Try again</button><a class="text-link back-link" href="/">Back to the website</a></section>`;
    $("#retry").onclick = () => location.reload();
  }
}

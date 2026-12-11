import { appConfig } from "../config/app.js";
import type { PublicFormView } from "../services/public-enquiry.service.js";

/**
 * Escapes every value interpolated into the page. The form's text comes from a
 * manager, but it is rendered to the open internet, so it is escaped anyway —
 * a stored script in a headline would run in every visitor's browser.
 */
function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const inputTypeFor: Record<string, string> = {
  text: "text",
  email: "email",
  tel: "tel",
  number: "number",
  url: "url",
  date: "date",
  time: "time",
};

type Field = PublicFormView["fields"][number];

/** Only http(s) images are rendered; anything else is dropped. */
function safeImage(url?: string) {
  return url && /^https?:\/\//i.test(url) ? escapeHtml(url) : "";
}

function questionHead(field: Field, id?: string) {
  const star = field.required ? ' <span class="req" aria-hidden="true">*</span>' : "";
  const title = id
    ? `<label class="q-title" for="${id}">${escapeHtml(field.label)}${star}</label>`
    : `<div class="q-title">${escapeHtml(field.label)}${star}</div>`;
  return `${title}${field.description ? `<p class="q-help">${escapeHtml(field.description)}</p>` : ""}`;
}

function renderField(field: Field) {
  const name = escapeHtml(field.name);
  const id = `custom_${name}`;
  const required = field.required ? " required" : "";
  const placeholder = field.placeholder ? ` placeholder="${escapeHtml(field.placeholder)}"` : ' placeholder="Your answer"';

  if (field.type === "section") {
    return `<section class="card section"><h2>${escapeHtml(field.label)}</h2>${field.description ? `<p>${escapeHtml(field.description)}</p>` : ""}</section>`;
  }
  if (field.type === "radio" || field.type === "checkbox") {
    const choices = field.options
      .map(
        (option, index) =>
          `<label class="choice"><input type="${field.type}" name="${id}" value="${escapeHtml(option)}" id="${id}_${index}" /><span>${escapeHtml(option)}</span></label>`,
      )
      .join("");
    return `<div class="card q" data-group="${name}"${field.required ? " data-required" : ""}>${questionHead(field)}<div class="choices">${choices}</div></div>`;
  }
  if (field.type === "scale") {
    const [low = "", high = ""] = field.options;
    const points = [1, 2, 3, 4, 5]
      .map((point) => `<label class="point"><span>${point}</span><input type="radio" name="${id}" value="${point}" /></label>`)
      .join("");
    return `<div class="card q" data-group="${name}"${field.required ? " data-required" : ""}>${questionHead(field)}<div class="scale"><span class="scale-label">${escapeHtml(low)}</span>${points}<span class="scale-label">${escapeHtml(high)}</span></div></div>`;
  }
  if (field.type === "textarea") {
    return `<div class="card q">${questionHead(field, id)}<textarea id="${id}" data-custom="${name}" rows="3" maxlength="2000"${required}${placeholder}></textarea></div>`;
  }
  if (field.type === "select") {
    const options = field.options.map((option) => `<option value="${escapeHtml(option)}">${escapeHtml(option)}</option>`).join("");
    return `<div class="card q">${questionHead(field, id)}<select id="${id}" data-custom="${name}"${required}><option value="">Choose</option>${options}</select></div>`;
  }
  return `<div class="card q">${questionHead(field, id)}<input id="${id}" data-custom="${name}" type="${inputTypeFor[field.type] ?? "text"}" maxlength="2000"${required}${placeholder} /></div>`;
}

function standardQuestion(id: string, label: string, input: string, required = false) {
  return `<div class="card q"><label class="q-title" for="${id}">${label}${required ? ' <span class="req" aria-hidden="true">*</span>' : ""}</label>${input}</div>`;
}

/**
 * One self-contained page: no bundler, no CDN, nothing to deploy separately.
 * The `nonce` is what lets the inline script and style run under the route's
 * Content-Security-Policy; without it the page renders but does nothing.
 */
export function renderEnquiryFormPage(view: PublicFormView, nonce: string) {
  const submitUrl = `${appConfig.apiPrefix}/public/forms/${encodeURIComponent(view.slug)}/submit`;
  const accent = /^#[0-9a-fA-F]{6}$/.test(view.themeColor ?? "") ? (view.themeColor as string) : "#673ab7";
  const logo = safeImage(view.logoUrl);
  const banner = safeImage(view.bannerUrl);
  const productOptions = view.products
    .map((product) => `<option value="${escapeHtml(product.id)}">${escapeHtml(product.productName)}</option>`)
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<title>${escapeHtml(view.title)}</title>
<style nonce="${nonce}">
  :root {
    --accent: ${accent}; --bg: color-mix(in srgb, var(--accent) 12%, #f1f3f4); --card: #ffffff;
    --text: #202124; --muted: #5f6368; --border: #dadce0; --error: #d93025;
  }
  @media (prefers-color-scheme: dark) {
    :root { --bg: color-mix(in srgb, var(--accent) 10%, #121316); --card: #1f2125; --text: #e8eaed; --muted: #9aa0a6; --border: #3c4043; --error: #f28b82; }
  }
  * { box-sizing: border-box; }
  html { -webkit-text-size-adjust: 100%; }
  body { margin: 0; min-height: 100vh; background: var(--bg); color: var(--text); font: 15px/1.55 "Segoe UI", Roboto, system-ui, -apple-system, sans-serif; }
  .page { width: 100%; max-width: 680px; margin: 0 auto; padding: 16px 12px 48px; }
  .banner { display: block; width: 100%; aspect-ratio: 4 / 1; object-fit: cover; border-radius: 10px; margin-bottom: 12px; background: var(--card); }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 20px 22px; margin-bottom: 12px; overflow-wrap: anywhere; }
  .card.q:focus-within { border-left: 4px solid var(--accent); padding-left: 19px; }
  .card.q.err { border-color: var(--error); }
  .head { border-top: 10px solid var(--accent); padding-top: 18px; }
  .brand { display: flex; align-items: center; gap: 14px; }
  .logo { max-height: 56px; max-width: 140px; object-fit: contain; flex-shrink: 0; }
  h1 { margin: 0; font-size: clamp(1.5rem, 5vw, 2rem); font-weight: 500; line-height: 1.25; }
  .lede { margin: 12px 0 0; color: var(--text); white-space: pre-line; }
  .req-note { margin: 14px 0 0; padding-top: 12px; border-top: 1px solid var(--border); color: var(--error); font-size: 0.85rem; }
  .section { border-top: 6px solid var(--accent); }
  .section h2 { margin: 0; font-size: 1.15rem; font-weight: 500; }
  .section p { margin: 6px 0 0; color: var(--muted); white-space: pre-line; }
  .q-title { display: block; font-size: 1rem; font-weight: 500; margin-bottom: 4px; }
  .q-help { margin: 0 0 8px; color: var(--muted); font-size: 0.85rem; white-space: pre-line; }
  .req { color: var(--error); }
  input[type=text], input[type=email], input[type=tel], input[type=number], input[type=url], input[type=date], input[type=time], select, textarea {
    width: 100%; margin-top: 8px; padding: 10px 2px 8px; font: inherit; color: var(--text); background: transparent;
    border: 0; border-bottom: 1px solid var(--border); border-radius: 0; outline: none; transition: border-color .15s;
  }
  select { padding: 10px 8px; border: 1px solid var(--border); border-radius: 6px; max-width: 320px; background: var(--card); }
  textarea { resize: vertical; min-height: 44px; }
  input:focus, textarea:focus { border-bottom: 2px solid var(--accent); }
  select:focus { border-color: var(--accent); }
  .choices { display: grid; gap: 4px; margin-top: 8px; }
  .choice { display: flex; align-items: center; gap: 12px; padding: 8px 4px; border-radius: 6px; cursor: pointer; }
  .choice:hover { background: color-mix(in srgb, var(--accent) 6%, transparent); }
  input[type=radio], input[type=checkbox] { width: 20px; height: 20px; margin: 0; accent-color: var(--accent); flex-shrink: 0; }
  .scale { display: flex; align-items: flex-end; justify-content: space-between; gap: 6px; margin-top: 12px; flex-wrap: wrap; }
  .point { display: flex; flex-direction: column; align-items: center; gap: 6px; cursor: pointer; min-width: 32px; }
  .scale-label { color: var(--muted); font-size: 0.85rem; padding-bottom: 2px; }
  .actions { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 4px; }
  button { font: inherit; font-weight: 500; border: 0; border-radius: 6px; cursor: pointer; }
  .submit { padding: 10px 26px; color: #fff; background: var(--accent); box-shadow: 0 1px 2px rgba(0,0,0,.2); }
  .submit[disabled] { opacity: 0.6; cursor: progress; }
  .clear { padding: 10px 8px; background: transparent; color: var(--accent); }
  .trap { position: absolute; left: -9999px; width: 1px; height: 1px; overflow: hidden; }
  .note { margin: 18px 0 0; font-size: 0.8rem; color: var(--muted); text-align: center; }
  .alert { margin: 0 0 12px; padding: 12px 16px; border-radius: 8px; font-size: 0.9rem; display: none; }
  .alert.bad { display: block; background: color-mix(in srgb, var(--error) 14%, var(--card)); color: var(--error); border: 1px solid var(--error); }
  .done { text-align: center; }
  .done svg { width: 52px; height: 52px; color: var(--accent); }
  .done h2 { margin: 12px 0 6px; font-size: 1.3rem; font-weight: 500; }
  .done p { margin: 0; color: var(--muted); }
  @media (max-width: 480px) { .card { padding: 16px; } .card.q:focus-within { padding-left: 13px; } .page { padding: 8px 8px 32px; } }
</style>
</head>
<body>
<main class="page">
  ${banner ? `<img class="banner" src="${banner}" alt="" />` : ""}
  <div id="formWrap">
    <header class="card head">
      <div class="brand">${logo ? `<img class="logo" src="${logo}" alt="" />` : ""}<h1>${escapeHtml(view.headline || view.title)}</h1></div>
      ${view.description ? `<p class="lede">${escapeHtml(view.description)}</p>` : ""}
      <p class="req-note">* Indicates required question</p>
    </header>
    <div class="alert" id="alert" role="alert"></div>
    <form id="enquiry" novalidate>
      ${standardQuestion("name", "Your name", '<input id="name" name="name" type="text" autocomplete="name" required maxlength="160" placeholder="Your answer" />', true)}
      ${standardQuestion("phone", "Phone number", '<input id="phone" name="phone" type="tel" autocomplete="tel" required maxlength="32" placeholder="Your answer" />', true)}
      ${standardQuestion("email", "Email", '<input id="email" name="email" type="email" autocomplete="email" maxlength="180" placeholder="Your answer" />')}
      ${standardQuestion("company", "Company", '<input id="company" name="company" type="text" autocomplete="organization" maxlength="180" placeholder="Your answer" />')}
      ${view.products.length ? standardQuestion("productId", "Which product or service?", `<select id="productId"><option value="">Choose</option>${productOptions}</select>`) : ""}
      ${standardQuestion("requirement", "What do you need?", '<textarea id="requirement" rows="3" maxlength="2000" placeholder="Tell us about your requirement"></textarea>')}
      ${standardQuestion("city", "City", '<input id="city" type="text" maxlength="120" placeholder="Your answer" />')}
      ${view.fields.map(renderField).join("\n      ")}
      <div class="trap" aria-hidden="true">
        <label>Leave this empty<input id="honeypot" type="text" tabindex="-1" autocomplete="off" /></label>
      </div>
      <div class="actions">
        <button class="submit" type="submit" id="submit">Submit</button>
        <button class="clear" type="button" id="clear">Clear form</button>
      </div>
      <p class="note">We will only use your details to answer this enquiry.</p>
    </form>
  </div>
  <div class="card head done" id="done" hidden>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" />
    </svg>
    <h2>Response recorded</h2>
    <p id="doneMessage"></p>
  </div>
</main>
<script nonce="${nonce}">
(function () {
  var openedAt = Date.now();
  var form = document.getElementById("enquiry");
  var button = document.getElementById("submit");
  var alertBox = document.getElementById("alert");
  var params = new URLSearchParams(location.search);

  function fail(message, card) {
    alertBox.textContent = message;
    alertBox.className = "alert bad";
    if (card) { card.classList.add("err"); card.scrollIntoView({ behavior: "smooth", block: "center" }); }
    else alertBox.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  function cardOf(el) { return el.closest(".card"); }

  document.getElementById("clear").addEventListener("click", function () {
    if (confirm("Clear all answers from the form?")) { form.reset(); alertBox.className = "alert"; }
  });
  form.addEventListener("input", function (event) { var card = cardOf(event.target); if (card) card.classList.remove("err"); });
  form.addEventListener("change", function (event) { var card = cardOf(event.target); if (card) card.classList.remove("err"); });

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    alertBox.className = "alert";
    var errs = form.querySelectorAll(".err");
    for (var e = 0; e < errs.length; e++) errs[e].classList.remove("err");

    var nameEl = document.getElementById("name");
    var phoneEl = document.getElementById("phone");
    var name = nameEl.value.trim();
    var phone = phoneEl.value.trim();
    if (name.length < 2) return fail("Please enter your name.", cardOf(nameEl));
    if (phone.length < 6) return fail("Please enter a phone number we can reach you on.", cardOf(phoneEl));

    var answers = {};
    var customs = form.querySelectorAll("[data-custom]");
    for (var i = 0; i < customs.length; i++) {
      var value = customs[i].value.trim();
      if (customs[i].hasAttribute("required") && !value) return fail("This is a required question.", cardOf(customs[i]));
      if (value) answers[customs[i].getAttribute("data-custom")] = value;
    }
    var groups = form.querySelectorAll("[data-group]");
    for (var g = 0; g < groups.length; g++) {
      var picked = groups[g].querySelectorAll("input:checked");
      var values = [];
      for (var p = 0; p < picked.length; p++) values.push(picked[p].value);
      if (groups[g].hasAttribute("data-required") && !values.length) return fail("This is a required question.", groups[g]);
      if (values.length) answers[groups[g].getAttribute("data-group")] = values.join(", ").slice(0, 2000);
    }

    var productEl = document.getElementById("productId");
    var payload = {
      name: name,
      phone: phone,
      email: document.getElementById("email").value.trim(),
      company: document.getElementById("company").value.trim(),
      requirement: document.getElementById("requirement").value.trim(),
      city: document.getElementById("city").value.trim(),
      answers: answers,
      honeypot: document.getElementById("honeypot").value,
      elapsedMs: Date.now() - openedAt,
      campaign: {
        source: params.get("utm_source") || "",
        medium: params.get("utm_medium") || "",
        campaign: params.get("utm_campaign") || "",
        adId: params.get("ad_id") || params.get("utm_content") || ""
      }
    };
    if (productEl && productEl.value) {
      payload.productId = productEl.value;
      payload.productName = productEl.options[productEl.selectedIndex].text;
    }

    button.disabled = true;
    button.textContent = "Submitting…";

    fetch(${JSON.stringify(submitUrl)}, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    })
      .then(function (response) {
        return response.json().catch(function () { return null; }).then(function (json) {
          return { ok: response.ok, status: response.status, json: json };
        });
      })
      .then(function (result) {
        if (!result.ok) {
          var message = result.status === 429
            ? "Too many submissions from this connection. Please try again later."
            : (result.json && result.json.message) || "Something went wrong. Please try again.";
          throw new Error(message);
        }
        document.getElementById("doneMessage").textContent =
          (result.json && result.json.data && result.json.data.thankYouMessage) || "We will contact you shortly.";
        document.getElementById("formWrap").hidden = true;
        document.getElementById("done").hidden = false;
        window.scrollTo({ top: 0, behavior: "smooth" });
      })
      .catch(function (error) {
        fail(error.message || "Network error. Please try again.");
        button.disabled = false;
        button.textContent = "Submit";
      });
  });
})();
</script>
</body>
</html>`;
}

/** Shown when a slug is unknown or its form was switched off. */
export function renderFormUnavailablePage(nonce: string) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<title>Form unavailable</title>
<style nonce="${nonce}">
  :root { --bg: #f4f5f7; --card: #fff; --text: #16181d; --muted: #646b7a; --border: #d8dce4; }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #14161a; --card: #1c1f26; --text: #eef0f4; --muted: #9aa3b2; --border: #2e333d; }
  }
  body {
    margin: 0; min-height: 100vh; background: var(--bg); color: var(--text);
    font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    display: flex; align-items: center; justify-content: center; padding: 24px 16px;
  }
  .card {
    max-width: 420px; width: 100%; background: var(--card); border: 1px solid var(--border);
    border-radius: 14px; padding: 32px 24px; text-align: center;
  }
  h1 { margin: 0 0 10px; font-size: 1.25rem; }
  p { margin: 0; color: var(--muted); }
</style>
</head>
<body>
  <main class="card">
    <h1>This form is no longer available</h1>
    <p>The link may have expired or been turned off. Please contact us directly and we will help.</p>
  </main>
</body>
</html>`;
}

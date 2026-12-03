// Login-Seite der eigenen Anmeldung: Passwort, danach Code aus der Authenticator-App; oder ein Passkey allein.
(function () {
  const { t, apply } = window.I18N;
  apply();
  const $ = id => document.getElementById(id);
  const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  let ticket = "";
  async function post(path, body) {
    const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Herdr-App": "1" }, body: JSON.stringify(body || {}), credentials: "same-origin" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(t(d.error || "Fehler {n}", { n: r.status }));
    return d;
  }
  const show = msg => { $("err").textContent = msg || ""; };
  const done = () => { location.replace("/"); };
  // Zweimal Enter schickt nur einen Versuch (jeder zählt gegen die Sperre nach Fehlversuchen)
  let busy = false;
  const once = fn => async e => {
    e && e.preventDefault && e.preventDefault();
    if (busy) return;
    busy = true;
    const btns = document.querySelectorAll("button"); btns.forEach(b => { b.disabled = true; });
    try { await fn(e); } finally { busy = false; btns.forEach(b => { b.disabled = false; }); }
  };

  $("pwForm").addEventListener("submit", once(async () => {
    show("");
    try {
      const r = await post("/api/auth/login", { password: $("pw").value });
      if (r.step === "totp") { ticket = r.ticket; $("pwForm").hidden = true; $("codeForm").hidden = false; $("code").focus(); return; }
      done();
    } catch (err) { show(err.message); $("pw").select(); }
  }));
  $("codeForm").addEventListener("submit", once(async () => {
    show("");
    try { await post("/api/auth/login", { ticket, code: $("code").value }); done(); }
    catch (err) {
      show(err.message); $("code").value = "";
      if (/abgelaufen|expired/i.test(err.message)) { $("codeForm").hidden = true; $("pwForm").hidden = false; }
    }
  }));

  // Passkey: nur anbieten, wenn der Browser es kann und einer eingetragen ist
  if (window.PublicKeyCredential) post("/api/auth/passkey/options").then(o => {
    if (!o.passkeys) return;
    $("pkWrap").hidden = false; $("pkBtn").hidden = false;
  }).catch(() => {});
  $("pkBtn").addEventListener("click", once(async () => {
    show("");
    try {
      const o = await post("/api/auth/passkey/options");
      const c = await navigator.credentials.get({ publicKey: { challenge: unb64u(o.challenge), rpId: o.rpId, userVerification: "required", timeout: 300000 } });
      await post("/api/auth/passkey/login", { id: b64u(c.rawId), clientDataJSON: b64u(c.response.clientDataJSON), authenticatorData: b64u(c.response.authenticatorData), signature: b64u(c.response.signature) });
      done();
    } catch (err) { if (err.name !== "NotAllowedError") show(err.message); }
  }));
})();

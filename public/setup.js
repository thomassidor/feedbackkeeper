// A new desk's setup page: the code from its log, and the password to use from now on. Then you're logged in.
const form = document.getElementById("setupForm");
const err = document.getElementById("setupErr");
const say = (text) => { err.textContent = text; err.hidden = !text; };

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const { code, password, again } = form.elements;
  if (password.value !== again.value) { say("The two passwords differ."); again.select(); return; }
  const button = form.querySelector("button");
  button.disabled = true; say("");
  try {
    const res = await fetch("/api/claim", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: code.value, password: password.value }) });
    const body = await res.json().catch(() => ({}));
    if (res.ok) { location.href = "/"; return; }
    say(body.error || `Couldn't set the desk up (${res.status}).`);
    if (res.status === 401) code.select();
  } catch { say("Couldn't reach the desk."); }
  button.disabled = false;
});

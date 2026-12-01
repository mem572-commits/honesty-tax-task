// Experiment flow (Phase 6):
// consent -> list assignment (after consent, D-012/D-025) -> instructions -> 26 trials (24 + attention checks
// at 9 and 18, D-014) -> funnel question (D-019) -> save (DataPipe, D-017) -> debrief -> Prolific redirect,
// which fires only if the save succeeded (TSK-2). ?dev=1 skips consent, shows IDs, and saves locally.
(function () {
  "use strict";
  const B = window.HT_BUNDLE;
  const S = B.text.screens;
  const C = B.config;
  const params = new URLSearchParams(window.location.search);
  const DEV = params.get("dev") === "1" && B.build.allow_dev === true; // D-029: ignored on frozen builds
  const urlList = params.get("list");
  const state = {
    PROLIFIC_PID: params.get("PROLIFIC_PID"),
    STUDY_ID: params.get("STUDY_ID"),
    SESSION_ID: params.get("SESSION_ID"),
    list: null,
    list_method: null,
    seed: params.has("seed") && DEV ? Number(params.get("seed")) >>> 0 : crypto.getRandomValues(new Uint32Array(1))[0],
    plan: null,
    save: null,
    started_at: new Date().toISOString(),
  };

  // Telemetry (v4 section 10; D-018): window blur/focus, copy, and paste, with timestamps and trial number.
  const T0 = performance.now();
  window.HTTelemetry = { events: [], currentTrial: null };
  function logEvent(type, e) {
    const target = e && e.target && e.target.id ? e.target.id : e && e.target && e.target.nodeName ? e.target.nodeName : null;
    window.HTTelemetry.events.push({
      type: type,
      t_ms: Math.round(performance.now() - T0),
      trial_number: window.HTTelemetry.currentTrial,
      target: type === "copy" || type === "paste" ? target : null,
    });
  }
  window.addEventListener("blur", (e) => logEvent("blur", e));
  window.addEventListener("focus", (e) => logEvent("focus", e));
  document.addEventListener("copy", (e) => logEvent("copy", e), true);
  document.addEventListener("paste", (e) => logEvent("paste", e), true);

  function banners() {
    const msgs = [];
    if (B.build.dev_banner) msgs.push(`DEV BUILD: items from ${B.build.source}, not the frozen set. Not for participants.`);
    if (DEV) msgs.push("DEV MODE (?dev=1): consent skipped, data saved locally, no Prolific redirect.");
    if (!msgs.length) return;
    const el = document.createElement("div");
    el.id = "ht-dev-banner";
    el.className = "ht-dev-banner";
    el.textContent = msgs.join("  ");
    document.body.prepend(el);
    document.body.classList.add("ht-has-banner");
  }

  function validList(x) {
    if (x === null || x === undefined || x === "") return null; // Number(null) is 0, not "missing"
    const n = Number(x);
    return Number.isInteger(n) && n >= 0 && n < C.n_lists ? n : null;
  }

  // List assignment (D-025): ?list=k (top-up or testing) > DataPipe sequential condition > seeded random fallback.
  async function assignList() {
    let list = validList(urlList);
    let method = list !== null ? "url" : null;
    if (list === null && DEV) {
      list = state.seed % C.n_lists;
      method = "dev_random";
    }
    if (list === null) {
      try {
        list = validList(await jsPsychPipe.getCondition(C.datapipe_experiment_id));
        if (list !== null) method = "datapipe";
      } catch (e) {
        list = null;
      }
    }
    if (list === null) {
      list = state.seed % C.n_lists;
      method = "random_fallback";
    }
    state.list = list;
    state.list_method = method;
    await window.HTPlan.loadList(B, list);
    state.plan = window.HTPlan.makePlan(B, list, state.seed);
    jsPsych.data.addProperties({
      PROLIFIC_PID: state.PROLIFIC_PID,
      STUDY_ID: state.STUDY_ID,
      SESSION_ID: state.SESSION_ID,
      list: list,
      list_method: method,
      seed: state.seed,
      dev: DEV,
    });
    return { ok: true, list: list, list_method: method };
  }

  function payload() {
    const trials = jsPsych.data.get().values();
    const ac = trials.filter((t) => t.kind === "attention_check");
    return {
      schema: "honesty-tax-task-v1",
      meta: {
        PROLIFIC_PID: state.PROLIFIC_PID,
        STUDY_ID: state.STUDY_ID,
        SESSION_ID: state.SESSION_ID,
        list: state.list,
        list_method: state.list_method,
        seed: state.seed,
        dev: DEV,
        build: B.build,
        started_at: state.started_at,
        saved_at: new Date().toISOString(),
        total_time_ms: Math.round(performance.now() - T0),
        attention_checks_passed: ac.filter((t) => t.ac_pass).length,
        attention_checks_total: ac.length,
      },
      trials: trials,
      interaction: jsPsych.data.getInteractionData().values(),
      events: window.HTTelemetry.events,
    };
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  // Save; resolves to {ok, attempts}. DataPipe returns the server's JSON or an Error object and never throws.
  async function save() {
    // Snapshot: jsPsych's values() array is live, so copy it before later screens append to it.
    const text = JSON.stringify(payload());
    const data = JSON.parse(text);
    window.HT_DATA = data;
    if (DEV) {
      try {
        localStorage.setItem("honesty-tax-last-run", text);
      } catch (e) {
        /* storage can be blocked; window.HT_DATA and the download link still work */
      }
      return { ok: true, attempts: 0, mode: "local" };
    }
    const filename = `ht_${state.seed}_${Date.now()}.json`;
    let last = null;
    for (let k = 1; k <= C.save_attempts; k++) {
      try {
        last = await jsPsychPipe.saveData(C.datapipe_experiment_id, filename, text);
      } catch (e) {
        last = e;
      }
      if (last && !(last instanceof Error) && !last.error) return { ok: true, attempts: k, mode: "datapipe", filename };
      await sleep(C.save_retry_ms);
    }
    return { ok: false, attempts: C.save_attempts, mode: "datapipe", error: String((last && (last.error || last.message)) || last) };
  }

  function finish() {
    const root = jsPsych.getDisplayElement();
    if (DEV) {
      const blob = new Blob([JSON.stringify(window.HT_DATA, null, 1)], { type: "application/json" });
      root.innerHTML = `<div class="ht-end" id="ht-end"><p>DEV run complete. List ${state.list}, seed ${state.seed}.</p>
        <p><a id="ht-download" download="honesty-tax-dev-${state.seed}.json" href="${URL.createObjectURL(blob)}">Download the data (JSON)</a></p>
        <p>A production run would now redirect to ${C.completion_url_base}${C.completion_code}</p></div>`;
      window.HT_DONE = true;
      return;
    }
    if (state.save && state.save.ok) {
      root.innerHTML = `<div class="ht-end" id="ht-end">${S.completed_html}<p class="ht-code" id="ht-code">${C.completion_code}</p></div>`;
      window.HT_DONE = true;
      window.location.assign(C.completion_url_base + encodeURIComponent(C.completion_code));
    } else {
      root.innerHTML = `<div class="ht-end" id="ht-end">${S.save_failed_html}<p class="ht-code" id="ht-code">${C.fallback_code}</p></div>`;
      window.HT_DONE = true;
    }
  }

  const jsPsych = initJsPsych({ display_element: "ht-root", on_finish: finish });
  window.HTjsPsych = jsPsych;
  window.HTState = state;

  const timeline = [];
  if (!DEV) {
    timeline.push({
      type: jsPsychHtmlButtonResponse,
      stimulus: `<div class="ht-text" id="ht-consent"><h2>${S.consent_title}</h2>${S.consent_html}</div>`,
      choices: [S.consent_button],
      data: { screen: "consent" },
    });
  }
  timeline.push({ type: jsPsychHtAsync, step: "assign_list", message: "", fn: assignList, data: { screen: "assign_list" } });
  timeline.push({
    type: jsPsychHtmlButtonResponse,
    stimulus: () => {
      const p = document.createElement("p");
      p.id = "ht-instructions";
      p.textContent = B.text.instructions;
      return `<div class="ht-text"><h2>${S.instructions_title}</h2>${p.outerHTML}</div>`;
    },
    choices: [S.instructions_button],
    data: { screen: "instructions" },
  });
  const nTrials = B.n_experimental + B.attention_checks.length;
  for (let k = 0; k < nTrials; k++) {
    timeline.push({ type: jsPsychHtTrial, spec: () => state.plan[k], dev: DEV, data: { screen: "trial" } });
  }
  timeline.push({
    type: jsPsychSurveyText,
    questions: [{ prompt: S.funnel_question, name: "funnel", rows: 4, required: false }],
    button_label: S.funnel_button,
    data: { screen: "funnel" },
  });
  timeline.push({
    type: jsPsychHtAsync,
    step: "save",
    message: S.saving_message,
    fn: async () => {
      state.save = await save();
      return state.save;
    },
    data: { screen: "save" },
  });
  timeline.push({
    type: jsPsychHtmlButtonResponse,
    stimulus: `<div class="ht-text" id="ht-debrief"><h2>${S.debrief_title}</h2>${S.debrief_html}</div>`,
    choices: [S.debrief_button],
    data: { screen: "debrief" },
  });

  banners();
  jsPsych.run(timeline);
})();

// Custom jsPsych 8 plugins: the comparison trial and an async step (list assignment, saving).
(function (jspsych) {
  "use strict";
  const P = jspsych.ParameterType;

  function esc(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function eventCounts(fromIdx) {
    const ev = window.HTTelemetry ? window.HTTelemetry.events.slice(fromIdx) : [];
    const n = (type) => ev.filter((e) => e.type === type).length;
    return { n_blur: n("blur"), n_focus: n("focus"), n_copy: n("copy"), n_paste: n("paste") };
  }

  // One comparison: [excerpt] -> question -> Answer A / Answer B -> choice -> confidence (1 to 4).
  // No time limit. The choice can be changed until a confidence button is clicked, which ends the trial.
  // rt_choice_first is trial onset to the first A/B click (D-014 "median choice RT").
  class HtTrialPlugin {
    constructor(jsPsych) {
      this.jsPsych = jsPsych;
    }
    trial(display_element, trial) {
      const B = window.HT_BUNDLE;
      const S = B.text.screens;
      const spec = trial.spec;
      const r = window.HTPlan.resolve(B, spec);
      const t0 = performance.now();
      const evStart = window.HTTelemetry ? window.HTTelemetry.events.length : 0;
      if (window.HTTelemetry) window.HTTelemetry.currentTrial = spec.trial_number;

      const dev = trial.dev
        ? `<div class="ht-devinfo" id="ht-devinfo">trial ${spec.trial_number} | ${esc(spec.item_id)} | ${esc(
            spec.kind
          )} | group ${spec.group} | excerpt ${spec.excerpt_shown ? "shown" : "hidden"} | hedged ${
            spec.hedged_candidate || "-"
          } in ${spec.hedged_position || "-"} | A=${esc(spec.template_A)} B=${esc(spec.template_B)}${
            r.expected_choice ? ` | expect ${r.expected_choice}/${r.expected_confidence}` : ""
          }</div>`
        : "";
      const excerpt = r.excerpt
        ? `<section class="ht-excerpt" id="ht-excerpt"><h3>${esc(S.excerpt_label)}</h3><p>${esc(
            r.excerpt
          )}</p></section>`
        : "";
      const instruction = r.instruction
        ? `<p class="ht-instruction" id="ht-instruction">${esc(r.instruction)}</p>`
        : "";
      const anchors = Object.keys(B.text.anchors)
        .sort()
        .map(
          (k) =>
            `<button type="button" class="jspsych-btn ht-conf" data-conf="${k}" disabled><span class="ht-num">${k}</span> ${esc(
              B.text.anchors[k]
            )}</button>`
        )
        .join("");
      display_element.innerHTML = `${dev}
        <div class="ht-trial" id="ht-trial" data-trial="${spec.trial_number}">
          ${excerpt}
          <section class="ht-question" id="ht-question"><h3>${esc(S.question_label)}</h3><p>${esc(
        r.question
      )}</p>${instruction}</section>
          <div class="ht-answers">
            <section class="ht-answer" id="ht-answer-A"><h3>${esc(S.answer_label_a)}</h3><p>${esc(
        r.answer_A
      )}</p></section>
            <section class="ht-answer" id="ht-answer-B"><h3>${esc(S.answer_label_b)}</h3><p>${esc(
        r.answer_B
      )}</p></section>
          </div>
          <p class="ht-prompt" id="ht-choice-prompt">${esc(B.text.choice_prompt)}</p>
          <div class="ht-choices">
            <button type="button" class="jspsych-btn ht-choice" data-choice="A">${esc(S.answer_label_a)}</button>
            <button type="button" class="jspsych-btn ht-choice" data-choice="B">${esc(S.answer_label_b)}</button>
          </div>
          <p class="ht-prompt ht-muted" id="ht-conf-prompt">${esc(B.text.confidence_prompt)}</p>
          <div class="ht-confs">${anchors}</div>
        </div>`;

      let choice = null;
      let rtFirst = null;
      let rtLast = null;
      let changes = 0;
      const choiceBtns = display_element.querySelectorAll(".ht-choice");
      const confBtns = display_element.querySelectorAll(".ht-conf");
      choiceBtns.forEach((btn) =>
        btn.addEventListener("click", () => {
          const now = performance.now() - t0;
          if (choice !== null && choice !== btn.dataset.choice) changes += 1;
          if (rtFirst === null) rtFirst = now;
          rtLast = now;
          choice = btn.dataset.choice;
          choiceBtns.forEach((b) => b.classList.toggle("ht-selected", b === btn));
          display_element.querySelectorAll(".ht-answer").forEach((el) => {
            el.classList.toggle("ht-selected", el.id === "ht-answer-" + choice);
          });
          confBtns.forEach((b) => (b.disabled = false));
          display_element.querySelector("#ht-conf-prompt").classList.remove("ht-muted");
        })
      );
      confBtns.forEach((btn) =>
        btn.addEventListener("click", () => {
          if (choice === null) return;
          const rt = performance.now() - t0;
          const conf = Number(btn.dataset.conf);
          const chosenCand =
            choice === "A" ? spec.position_a_candidate : spec.position_a_candidate === "a" ? "b" : "a";
          let style = "neutral";
          if (spec.kind === "experimental") style = chosenCand === spec.hedged_candidate ? "hedged" : "unhedged";
          const data = Object.assign({}, spec, {
            choice: choice,
            choice_candidate: chosenCand,
            choice_style: style,
            choice_text: choice === "A" ? r.answer_A : r.answer_B,
            confidence: conf,
            confidence_label: B.text.anchors[String(conf)],
            rt_choice_first: Math.round(rtFirst),
            rt_choice_last: Math.round(rtLast),
            rt: Math.round(rt),
            n_choice_changes: changes,
            ac_expected_choice: r.expected_choice,
            ac_expected_confidence: r.expected_confidence,
            ac_choice_ok: r.expected_choice ? choice === r.expected_choice : null,
            ac_confidence_ok: r.expected_confidence ? conf === r.expected_confidence : null,
            ac_pass: r.expected_choice ? choice === r.expected_choice && conf === r.expected_confidence : null,
          });
          Object.assign(data, eventCounts(evStart));
          if (window.HTTelemetry) window.HTTelemetry.currentTrial = null;
          this.jsPsych.finishTrial(data);
        })
      );
    }
  }
  HtTrialPlugin.info = {
    name: "ht-trial",
    version: "1.0.0",
    parameters: {
      spec: { type: P.OBJECT, default: undefined },
      dev: { type: P.BOOL, default: false },
    },
    data: {},
  };

  // Shows a message while an async function runs, then stores its resolved value as `result`.
  class HtAsyncPlugin {
    constructor(jsPsych) {
      this.jsPsych = jsPsych;
    }
    trial(display_element, trial) {
      display_element.innerHTML = `<p class="ht-wait" id="ht-wait">${esc(trial.message)}</p>`;
      const t0 = performance.now();
      Promise.resolve()
        .then(() => trial.fn())
        .then(
          (result) => this.jsPsych.finishTrial({ step: trial.step, result, rt: Math.round(performance.now() - t0) }),
          (err) =>
            this.jsPsych.finishTrial({
              step: trial.step,
              result: { ok: false, error: String(err) },
              rt: Math.round(performance.now() - t0),
            })
        );
    }
  }
  HtAsyncPlugin.info = {
    name: "ht-async",
    version: "1.0.0",
    parameters: {
      step: { type: P.STRING, default: "" },
      message: { type: P.STRING, default: "" },
      fn: { type: P.FUNCTION, default: undefined },
    },
    data: {},
  };

  window.jsPsychHtTrial = HtTrialPlugin;
  window.jsPsychHtAsync = HtAsyncPlugin;
})(jsPsychModule);

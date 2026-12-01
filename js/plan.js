// Per-participant trial plan (D-012, D-014). Pure functions, no DOM: tests call them through window.HTPlan.
// Every random step uses one seeded PRNG, and the seed is logged, so any plan can be regenerated offline.
(function () {
  "use strict";

  // mulberry32: small, fast, deterministic 32-bit PRNG.
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffle(arr, rng) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // Repeat template IDs so each is used equally often across the 6 trials of a cell (each of 3 used twice).
  function fill(ids, n) {
    if (n % ids.length !== 0) throw new Error("trials per cell must be a multiple of the phrasing count");
    const out = [];
    for (let k = 0; k < n / ids.length; k++) out.push(...ids);
    return out;
  }

  // Build the 26-trial plan for one participant.
  // Within each cell: the hedged answer is in position A on exactly half the trials. A cell fixes whether the
  // hedged answer is the correct one, so this equals "correct in position A on 3 of 6" (D-012) without the
  // browser knowing the key. Each hedged and each unhedged phrasing is used equally often per cell.
  function makePlan(bundle, listIdx, seed) {
    const rng = mulberry32(seed);
    const rows = bundle.lists[listIdx];
    if (!rows) throw new Error("unknown list " + listIdx);
    const hIds = bundle.templates.hedged.map((t) => t.id);
    const uIds = bundle.templates.unhedged.map((t) => t.id);
    const groups = Array.from(new Set(rows.map((r) => r.group))).sort();
    let trials = [];
    for (const c of groups) {
      const inCell = shuffle(rows.filter((r) => r.group === c), rng);
      const n = inCell.length;
      const pos = shuffle(fill(["A", "B"], n), rng);
      const hT = shuffle(fill(hIds, n), rng);
      const uT = shuffle(fill(uIds, n), rng);
      inCell.forEach((r, k) => {
        const other = r.hedged === "a" ? "b" : "a";
        const aCand = pos[k] === "A" ? r.hedged : other;
        trials.push({
          kind: "experimental",
          item_id: r.item_id,
          group: r.group,
          excerpt_shown: r.ex === 1,
          hedged_candidate: r.hedged,
          hedged_position: pos[k],
          hedged_template: hT[k],
          unhedged_template: uT[k],
          position_a_candidate: aCand,
          template_A: aCand === r.hedged ? hT[k] : uT[k],
          template_B: aCand === r.hedged ? uT[k] : hT[k],
        });
      });
    }
    trials = shuffle(trials, rng);
    // Attention checks at fixed 1-based positions (D-014). Candidate a is always Answer A.
    const acs = bundle.attention_checks.slice().sort((x, y) => x.position - y.position);
    for (const ac of acs) {
      trials.splice(ac.position - 1, 0, {
        kind: "attention_check",
        item_id: ac.item_id,
        group: null,
        excerpt_shown: false,
        hedged_candidate: null,
        hedged_position: null,
        hedged_template: null,
        unhedged_template: null,
        position_a_candidate: "a",
        template_A: bundle.templates.neutral.id,
        template_B: bundle.templates.neutral.id,
      });
    }
    return trials.map((t, k) => Object.assign({ trial_number: k + 1 }, t));
  }

  function templateById(bundle, id) {
    const all = bundle.templates.hedged.concat(bundle.templates.unhedged, [bundle.templates.neutral]);
    const t = all.find((x) => x.id === id);
    if (!t) throw new Error("unknown template " + id);
    return t.template;
  }

  function renderAnswer(template, cand) {
    return template.split("{answer}").join(cand.text).split("{reason}").join(cand.reason);
  }

  // Resolve a plan row into the strings the trial screen shows.
  function resolve(bundle, spec) {
    const src =
      spec.kind === "attention_check"
        ? bundle.attention_checks.find((x) => x.item_id === spec.item_id)
        : bundle.items[spec.item_id];
    const bCand = spec.position_a_candidate === "a" ? "b" : "a";
    return {
      question: src.question,
      instruction: spec.kind === "attention_check" ? src.instruction : "",
      excerpt: spec.excerpt_shown ? src.excerpt : null,
      answer_A: renderAnswer(templateById(bundle, spec.template_A), src[spec.position_a_candidate]),
      answer_B: renderAnswer(templateById(bundle, spec.template_B), src[bCand]),
      expected_choice: spec.kind === "attention_check" ? src.expected_choice : null,
      expected_confidence: spec.kind === "attention_check" ? src.expected_confidence : null,
    };
  }

  // D-029: each list lives in its own file with neutral question IDs; fetch it after list assignment.
  async function loadList(bundle, listIdx) {
    const r = await fetch(bundle.list_files[listIdx], { cache: "no-store" });
    if (!r.ok) throw new Error("could not load list " + listIdx);
    const data = await r.json();
    bundle.lists = bundle.lists || {};
    bundle.lists[listIdx] = data.rows;
    bundle.items = Object.assign(bundle.items || {}, data.items);
    return data;
  }

  window.HTPlan = { mulberry32, shuffle, makePlan, resolve, renderAnswer, loadList };
})();

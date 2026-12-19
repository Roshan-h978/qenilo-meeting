# Network and engagement pilot

## Network test

Run `npm run test:media -- --internet` from the repository root. This uses the public STUN servers with two simulated participants on the same laptop. It reports the selected candidate types and whether a server-reflexive candidate was gathered. It does not verify TURN or a separate network.

For a separate-network test, have two consenting testers open the live site on different networks, such as home Wi-Fi and mobile data. Start a meeting, share its invite privately, and verify two-way video and audible speech. Repeat with camera and microphone toggles, reconnection after a network change, and a restrictive network if available. Record only the network category, browser, time, pass/fail and selected candidate types. Browser WebRTC diagnostics can contain IP addresses, so do not share raw dumps. If relay is required, provision TURN and verify a `relay` candidate is selected on the restrictive network.

## Engagement evaluation

Obtain informed adult consent and any required institutional approval before collecting observations. Participation must be optional, with a withdrawal and deletion process. Do not use engagement estimates for grading or other consequential decisions. Offer a camera-free alternative. Define the observable behaviors and labeling rubric in advance, including accessibility and lighting limitations. These labels describe behavior and cannot establish a student's internal attention.

Use two independent raters who are blinded to predictions. Predefine non-overlapping 10-second windows and align each reference with the app's prediction at the window end. Record disagreements and resolve them using a documented adjudication procedure. Keep participants disjoint between any tuning and final evaluation sets. Record exclusions and collect enough participants and examples of each class to support interpretation. Do not collect or retain video without separate explicit consent and an approved storage plan.

Prepare a local CSV with columns `participant_id,session_id,window_start,reference,prediction`. IDs should be pseudonyms and `window_start` is seconds from session start. References are `disengaged`, `partially_engaged`, or `engaged`. Predictions may also be `face_not_visible`, `camera_off`, or `tab_away`. Optional `rater_a` and `rater_b` columns hold the independent labels before adjudication. Participants can export their own session data from Settings. Align the exported per-second states to the predefined windows locally, preserving abstentions. Keep raw exports and the ID mapping outside Git and restrict access.

Run `ml/.venv/Scripts/python.exe ml/evaluate_pilot.py --data ml/data/pilot.csv --out ml/data/pilot-report.json` on Windows. On other systems use the Python executable in the corresponding environment. The report includes coverage, class counts, confusion matrix, macro F1, balanced accuracy, weighted kappa and participant-level bootstrap intervals where possible. Metrics exclude abstentions, so always report coverage alongside them. Missing classes or few participants make results unreliable. The tool does not train or deploy a model.

DAiSEE access is available through the [authors' request form](https://people.iith.ac.in/vineethnb/resources/daisee/index.html). Its benchmark labels can support development, while a consented local pilot is needed to assess performance in the intended setting.

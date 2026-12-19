# Engagement models

The normal model location is `public/models/engagement.onnx` with
`public/models/engagement.json`. Without these files the app uses its
rule-based detector.

## Synthetic demonstration

The files in `public/models/demo/` are trained on generated feature vectors.
They demonstrate the export and browser inference pipeline. Their evaluation
does not establish accuracy on people. Do not use them for grading or student
decisions. The evaluation is in `ml/reports/synthetic-evaluation.json`.

To enable the demonstration in a Vite build, set
`VITE_ENABLE_SYNTHETIC_ENGAGEMENT_MODEL=true` before starting or building.
Rebuild after changing this value. The study setup displays a warning.
Regenerate with `python ml/generate_demo.py` after installing
`ml/requirements.txt`.

## Training with labeled data

Request DAiSEE access from its authors at
https://people.iith.ac.in/vineethnb/resources/daisee/ and follow their terms.
Extract features with `python ml/extract_daisee.py --daisee PATH --model
PATH_TO_FACE_LANDMARKER --out ml/data/daisee_features.csv`, then run
`python ml/train.py --data ml/data/daisee_features.csv --data-source daisee`.
Review `ml/reports/evaluation.json` and test with the intended population
before deploying. Dataset-level results do not establish individual
attention or suitability for high-stakes decisions.

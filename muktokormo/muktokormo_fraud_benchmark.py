"""Evaluate three review-fraud rankings on one independently labeled test cohort.

Install numpy, pandas, scikit-learn and xgboost, then run:
    python muktokormo_fraud_benchmark.py reviews.csv

CSV columns:
    review_id, group_id, review_created_at, split, label, fraud_score
    text_similarity_score, review_frequency_score, account_age_risk_score
    transaction_authenticity_risk_score, reciprocal_behavior_score
    rating_anomaly_score

Use pseudonymous IDs. Group related reviews (such as both directions of a
contract or reviews in the same fraud ring) so they cannot cross the split.
Assign earlier reviews to train and a later representative cohort to test.
Use 1 for independently verified fraud and 0 for independently verified
genuine reviews. Exclude pending, dismissed and unknown cases. Have reviewers
adjudicate the test cohort regardless of fuzzy score. A selectively labeled
moderation queue does not support estimates for all platform reviews.

Export the six signals and fraud_score from the same point-in-time analysis
and engine version. Avoid scores recomputed using later marketplace activity.
"""

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import auc, precision_recall_curve
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

FEATURES = [
    "text_similarity_score",
    "review_frequency_score",
    "account_age_risk_score",
    "transaction_authenticity_risk_score",
    "reciprocal_behavior_score",
    "rating_anomaly_score",
]


def read_cohorts(path, budget):
    identifiers = ["review_id", "group_id", "review_created_at", "split"]
    columns = identifiers + ["label", "fraud_score"] + FEATURES
    frame = pd.read_csv(path, usecols=columns, dtype=dict.fromkeys(identifiers, "string"))
    for column in identifiers:
        frame[column] = frame[column].str.strip()
    if frame[identifiers].isna().any().any() or frame[identifiers].eq("").any().any():
        raise ValueError("Review IDs, group IDs, creation timestamps and split must be present.")
    if not frame.review_id.is_unique:
        raise ValueError("Each review_id must occur once.")
    if set(frame.split) != {"train", "test"} or set(frame.label) != {0, 1}:
        raise ValueError("Use train/test splits and binary labels 0 and 1.")
    frame["review_created_at"] = pd.to_datetime(
        frame.review_created_at, utc=True, format="ISO8601", errors="raise"
    )
    if frame.review_created_at.isna().any():
        raise ValueError("Every review requires a valid creation timestamp.")
    scores = frame[FEATURES + ["fraud_score"]].apply(pd.to_numeric, errors="raise")
    if not (scores.ge(0) & scores.le(100)).all().all():
        raise ValueError("All six signals and the fuzzy score must be in [0, 100].")
    frame[scores.columns] = scores

    train = frame.loc[frame.split == "train"]
    test = frame.loc[frame.split == "test"]
    if set(train.group_id) & set(test.group_id):
        raise ValueError("Related review groups must not cross the split.")
    if train.review_created_at.max() >= test.review_created_at.min():
        raise ValueError("All training reviews must predate the held-out reviews.")
    if train.label.nunique() != 2 or test.label.nunique() != 2:
        raise ValueError("Training and test each require both verified classes.")
    if len(test) < budget:
        raise ValueError(f"Held-out cohort requires at least {budget} reviews.")
    if test.fraud_score.gt(30).nunique() != 2:
        raise ValueError("Include independently verified flagged and unflagged test reviews.")
    return train, test


def ranking_metrics(test, scores, budget):
    labels = test.label.to_numpy(dtype=int)
    # Use the same stable, label-independent tie break across all models.
    order = np.lexsort((test.review_id.to_numpy(dtype=str), -scores))
    caught = int(labels[order[:budget]].sum())
    precision, recall, _ = precision_recall_curve(labels, scores)
    return {
        "fraud_in_top_k": caught,
        "precision_at_k": caught / budget,
        "recall_at_k": caught / int(labels.sum()),
        "pr_auc": float(auc(recall, precision)),
        "tied_at_cutoff": int(np.count_nonzero(scores == scores[order[budget - 1]])),
    }


def evaluate(path, budget, skip_xgboost):
    train, test = read_cohorts(path, budget)
    models = {"logistic_regression": make_pipeline(
        StandardScaler(), LogisticRegression(max_iter=1000)
    )}
    if not skip_xgboost:
        try:
            from xgboost import XGBClassifier
        except ImportError as error:
            raise ValueError("Install xgboost to run the full comparison.") from error
        models["xgboost"] = XGBClassifier(
            n_estimators=200, max_depth=3, learning_rate=0.05,
            tree_method="hist", eval_metric="logloss", random_state=42, n_jobs=1,
        )

    rankings = {"fuzzy_logic": test.fraud_score.to_numpy()}
    for name, model in models.items():
        model.fit(train[FEATURES], train.label)
        rankings[name] = model.predict_proba(test[FEATURES])[:, 1]

    flagged = test.fraud_score > 30
    return {
        "train_reviews": len(train),
        "held_out_reviews": len(test),
        "held_out_fraud": int(test.label.sum()),
        "held_out_flagged": int(flagged.sum()),
        "held_out_unflagged_fraud": int(test.loc[~flagged, "label"].sum()),
        "moderation_budget": budget,
        "pr_auc_method": "trapezoidal area under the precision-recall curve",
        "models": {name: ranking_metrics(test, scores, budget)
                   for name, scores in rankings.items()},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path)
    parser.add_argument("--budget", type=int, default=100)
    parser.add_argument("--skip-xgboost", action="store_true", help="Partial run for smoke testing")
    args = parser.parse_args()
    if args.budget < 1:
        parser.error("--budget must be positive")
    try:
        result = evaluate(args.csv, args.budget, args.skip_xgboost)
    except (ValueError, OSError) as error:
        parser.exit(2, f"{error}\n")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()

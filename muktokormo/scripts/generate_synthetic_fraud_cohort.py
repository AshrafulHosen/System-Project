"""Generate a reproducible synthetic cohort CSV for smoke-testing muktokormo_fraud_benchmark.py.

Usage:
    python scripts/generate_synthetic_fraud_cohort.py --output reports/fraud-benchmark/synthetic-cohort.csv
"""

import argparse
import csv
import datetime as dt
import random
from pathlib import Path


def clamp(val: float) -> float:
    return round(max(0.0, min(100.0, val)), 2)


def generate_rows(seed: int = 42):
    rng = random.Random(seed)
    rows = []
    base_time = dt.datetime(2026, 1, 1, 9, 0, 0, tzinfo=dt.timezone.utc)

    # 90 train contract pairs (180 reviews), 60 test contract pairs (120 reviews)
    total_pairs = 150
    for pair_idx in range(total_pairs):
        is_train = pair_idx < 90
        split = "train" if is_train else "test"
        group_id = f"grp-{pair_idx + 1:04d}"

        # ~22% of pairs are fraudulent
        is_fraud_pair = rng.random() < 0.22
        # Subtle fraud cases (~30% of fraud) have lower fuzzy scores (<= 30)
        is_subtle_fraud = is_fraud_pair and (rng.random() < 0.30)

        for direction_idx in range(2):
            review_idx = pair_idx * 2 + direction_idx + 1
            review_id = f"rev-{review_idx:04d}"
            # Ensure all train reviews strictly predate all test reviews
            offset_hours = pair_idx * 6 + direction_idx * 2
            created_at = (base_time + dt.timedelta(hours=offset_hours)).isoformat().replace("+00:00", "Z")

            if is_fraud_pair:
                if is_subtle_fraud:
                    text_sim = clamp(rng.uniform(22, 48))
                    freq = clamp(rng.uniform(25, 52))
                    age = clamp(rng.uniform(20, 45))
                    tx = clamp(rng.uniform(15, 42))
                    recip = clamp(rng.uniform(35, 65))
                    rating = clamp(rng.uniform(30, 58))
                    fuzzy_score = clamp(rng.uniform(18, 29.5))
                else:
                    text_sim = clamp(rng.uniform(45, 92))
                    freq = clamp(rng.uniform(40, 88))
                    age = clamp(rng.uniform(35, 90))
                    tx = clamp(rng.uniform(30, 85))
                    recip = clamp(rng.uniform(50, 95))
                    rating = clamp(rng.uniform(45, 90))
                    fuzzy_score = clamp(
                        0.22 * text_sim + 0.18 * freq + 0.15 * age + 0.20 * tx + 0.15 * recip + 0.10 * rating
                    )
                    if fuzzy_score <= 30:
                        fuzzy_score = clamp(rng.uniform(35, 78))
                label = 1
            else:
                text_sim = clamp(rng.uniform(0, 24))
                freq = clamp(rng.uniform(0, 26))
                age = clamp(rng.uniform(0, 30))
                tx = clamp(rng.uniform(0, 20))
                recip = clamp(rng.uniform(0, 25))
                rating = clamp(rng.uniform(0, 28))
                # Occasional noisy genuine review flagged by fuzzy > 30
                if rng.random() < 0.08:
                    text_sim = clamp(rng.uniform(38, 62))
                    fuzzy_score = clamp(rng.uniform(31, 46))
                else:
                    fuzzy_score = clamp(rng.uniform(4, 25))
                label = 0

            rows.append(
                {
                    "review_id": review_id,
                    "group_id": group_id,
                    "review_created_at": created_at,
                    "split": split,
                    "label": label,
                    "fraud_score": fuzzy_score,
                    "text_similarity_score": text_sim,
                    "review_frequency_score": freq,
                    "account_age_risk_score": age,
                    "transaction_authenticity_risk_score": tx,
                    "reciprocal_behavior_score": recip,
                    "rating_anomaly_score": rating,
                }
            )
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    rows = generate_rows(seed=args.seed)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    fieldnames = list(rows[0].keys())
    with args.output.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)
    print(f"Wrote {len(rows)} synthetic reviews to {args.output}")


if __name__ == "__main__":
    main()

-- =============================================================================
-- Bidirectional fuzzy-logic review-fraud detection
--
--   * review_fraud_analyses      one row per review: the six normalised inputs
--                                (0–100), FIS 1/2 intermediate risks, the final
--                                centroid fraud score, classification, fired rules
--                                and plain-English reasons. Re-analysis overwrites.
--   * review_fraud_verifications append-only admin audit trail. A 'pending_review'
--                                row is queued for suspicious / high-risk reviews;
--                                each admin decision adds a new row. The latest row
--                                is the current status.
--
-- Reviews themselves are untouched. Hiding a review still goes through
-- public.moderate_review, so ratings recompute and moderation is audited as before.
-- Only administrators can read these tables; all writes go through server routes
-- (service role) after an is_admin() check.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.review_fraud_analyses (
  id                                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id                           UUID NOT NULL UNIQUE REFERENCES public.reviews (id) ON DELETE CASCADE,
  direction                           TEXT NOT NULL CHECK (direction IN ('client_to_freelancer', 'freelancer_to_client')),
  text_similarity_score               NUMERIC(5, 2) NOT NULL CHECK (text_similarity_score BETWEEN 0 AND 100),
  review_frequency_score              NUMERIC(5, 2) NOT NULL CHECK (review_frequency_score BETWEEN 0 AND 100),
  account_age_risk_score              NUMERIC(5, 2) NOT NULL CHECK (account_age_risk_score BETWEEN 0 AND 100),
  transaction_authenticity_risk_score NUMERIC(5, 2) NOT NULL CHECK (transaction_authenticity_risk_score BETWEEN 0 AND 100),
  reciprocal_behavior_score           NUMERIC(5, 2) NOT NULL CHECK (reciprocal_behavior_score BETWEEN 0 AND 100),
  rating_anomaly_score                NUMERIC(5, 2) NOT NULL CHECK (rating_anomaly_score BETWEEN 0 AND 100),
  content_transaction_risk            NUMERIC(5, 2) NOT NULL CHECK (content_transaction_risk BETWEEN 0 AND 100),
  behavioral_risk                     NUMERIC(5, 2) NOT NULL CHECK (behavioral_risk BETWEEN 0 AND 100),
  fraud_score                         NUMERIC(5, 2) NOT NULL CHECK (fraud_score BETWEEN 0 AND 100),
  classification                      TEXT NOT NULL CHECK (classification IN ('likely_genuine', 'suspicious', 'high_risk')),
  activated_rules                     JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(activated_rules) = 'array'),
  reasons                             JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(reasons) = 'array'),
  feature_evidence                    JSONB NOT NULL DEFAULT '{}'::jsonb,
  engine_version                      TEXT NOT NULL,
  analyzed_at                         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS review_fraud_analyses_score_idx
  ON public.review_fraud_analyses (classification, fraud_score DESC);
CREATE INDEX IF NOT EXISTS review_fraud_analyses_direction_idx
  ON public.review_fraud_analyses (direction);

CREATE TABLE IF NOT EXISTS public.review_fraud_verifications (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id      UUID NOT NULL REFERENCES public.reviews (id) ON DELETE CASCADE,
  analysis_id    UUID NOT NULL REFERENCES public.review_fraud_analyses (id) ON DELETE CASCADE,
  status         TEXT NOT NULL CHECK (status IN ('pending_review', 'verified_genuine', 'confirmed_fraud', 'dismissed')),
  admin_decision TEXT CHECK (admin_decision IS NULL OR admin_decision IN ('approve', 'hide_review', 'flag_account', 'override_genuine')),
  admin_notes    TEXT CHECK (admin_notes IS NULL OR char_length(admin_notes) <= 2000),
  reviewed_by    UUID REFERENCES public.users (id) ON DELETE SET NULL,
  reviewed_at    TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Status and decision must agree; only queue rows have no reviewer.
  CONSTRAINT review_fraud_verifications_consistency CHECK (
    (status = 'pending_review' AND admin_decision IS NULL AND reviewed_at IS NULL)
    OR (status = 'verified_genuine' AND admin_decision IN ('approve', 'override_genuine') AND reviewed_at IS NOT NULL)
    OR (status = 'confirmed_fraud' AND admin_decision IN ('hide_review', 'flag_account') AND reviewed_at IS NOT NULL)
    OR (status = 'dismissed' AND admin_decision IS NULL AND reviewed_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS review_fraud_verifications_review_idx
  ON public.review_fraud_verifications (review_id, created_at DESC);
-- A review is queued for human review at most once; later decisions append rows.
CREATE UNIQUE INDEX IF NOT EXISTS review_fraud_verifications_one_queue_entry_idx
  ON public.review_fraud_verifications (review_id) WHERE status = 'pending_review';

-- The audit trail is append-only (rows may still disappear with their review).
CREATE OR REPLACE FUNCTION public.review_fraud_verifications_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'review_fraud_verifications is append-only';
END;
$$;

DROP TRIGGER IF EXISTS review_fraud_verifications_no_update ON public.review_fraud_verifications;
CREATE TRIGGER review_fraud_verifications_no_update
  BEFORE UPDATE ON public.review_fraud_verifications
  FOR EACH ROW EXECUTE FUNCTION public.review_fraud_verifications_immutable();

-- -----------------------------------------------------------------------------
-- RLS: administrators may read; nobody writes from the browser.
-- -----------------------------------------------------------------------------
ALTER TABLE public.review_fraud_analyses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.review_fraud_verifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS review_fraud_analyses_admin_select ON public.review_fraud_analyses;
CREATE POLICY review_fraud_analyses_admin_select ON public.review_fraud_analyses
  FOR SELECT TO authenticated
  USING (public.is_admin(auth.uid()));

DROP POLICY IF EXISTS review_fraud_verifications_admin_select ON public.review_fraud_verifications;
CREATE POLICY review_fraud_verifications_admin_select ON public.review_fraud_verifications
  FOR SELECT TO authenticated
  USING (public.is_admin(auth.uid()));

REVOKE ALL ON public.review_fraud_analyses FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.review_fraud_verifications FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.review_fraud_analyses TO authenticated;
GRANT SELECT ON public.review_fraud_verifications TO authenticated;
GRANT ALL ON public.review_fraud_analyses TO service_role;
GRANT ALL ON public.review_fraud_verifications TO service_role;
REVOKE ALL ON FUNCTION public.review_fraud_verifications_immutable() FROM PUBLIC, anon, authenticated;

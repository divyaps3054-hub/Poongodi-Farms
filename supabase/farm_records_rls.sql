ALTER TABLE public.farm_records ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.farm_records FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.farm_records TO authenticated;

DROP POLICY IF EXISTS farm_records_farm_access ON public.farm_records;
DROP POLICY IF EXISTS farm_records_authenticated_access ON public.farm_records;

CREATE POLICY farm_records_authenticated_access
  ON public.farm_records
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

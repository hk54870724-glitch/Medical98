-- 审批记录/迁移批次兼容列（与历史业务库结构对齐）
-- 幂等补齐，供 approvalHistory 查询与备份数据导入使用
BEGIN;

ALTER TABLE reimbursement_details ADD COLUMN IF NOT EXISTS import_batch_no character varying;
ALTER TABLE reimbursement_details ADD COLUMN IF NOT EXISTS legacy_row_ref character varying;
ALTER TABLE reimbursement_details ADD COLUMN IF NOT EXISTS year_id bigint;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'reimbursement_details_year_id_fkey'
  ) THEN
    ALTER TABLE reimbursement_details
      ADD CONSTRAINT reimbursement_details_year_id_fkey
      FOREIGN KEY (year_id) REFERENCES reimbursement_years(id) ON DELETE RESTRICT;
  END IF;
END $$;

ALTER TABLE invoice_registry ADD COLUMN IF NOT EXISTS import_batch_no character varying;

CREATE INDEX IF NOT EXISTS idx_reimbursement_details_import_batch ON reimbursement_details (import_batch_no);
CREATE INDEX IF NOT EXISTS idx_reimbursement_details_year ON reimbursement_details (year_id);
CREATE INDEX IF NOT EXISTS idx_invoice_registry_import_batch ON invoice_registry (import_batch_no);

-- 历史迁移导入明细使用 source_type='IMPORT'，补齐检查约束
ALTER TABLE reimbursement_details DROP CONSTRAINT IF EXISTS reimbursement_details_source_type_check;
ALTER TABLE reimbursement_details ADD CONSTRAINT reimbursement_details_source_type_check
  CHECK (source_type IN ('MANUAL', 'OCR', 'PDF', 'OFD', 'TEXT', 'URL', 'IMPORT'));

INSERT INTO schema_migrations(version) VALUES ('005_approval_history_columns')
ON CONFLICT (version) DO NOTHING;

COMMIT;

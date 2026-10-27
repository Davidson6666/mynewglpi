ALTER TYPE "public"."acao_auditoria" ADD VALUE 'relatorio_exportado';--> statement-breakpoint
-- Stage 6 (docs/etapa-6.md, D4): an exported report is audited with its KIND, PERIOD and FORMAT, and nothing else. The details accept one
-- new key, "relatorio", and only as an object of exactly those four fields with those shapes (never a number or a name from the report).
CREATE OR REPLACE FUNCTION public.auditoria_detalhes_validos(d jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $$
  SELECT CASE
    WHEN d IS NULL THEN true
    WHEN jsonb_typeof(d) <> 'object' THEN false
    WHEN EXISTS (
      SELECT 1 FROM jsonb_object_keys(d) k
      WHERE k NOT IN (
        'motivo', 'perfis_antes', 'perfis_depois',
        'permissoes_antes', 'permissoes_depois', 'dispositivo_novo',
        'alteracoes', 'importacao',
        'campo', 'maquina_id', 'chamado_id', 'recurso', 'recurso_id',
        'total_removido', 'prazo_dias', 'origem',
        'relatorio'
      )
    ) THEN false
    WHEN d ? 'alteracoes' AND jsonb_typeof(d -> 'alteracoes') <> 'array' THEN false
    WHEN d ? 'total_removido' AND jsonb_typeof(d -> 'total_removido') <> 'number' THEN false
    WHEN d ? 'prazo_dias' AND jsonb_typeof(d -> 'prazo_dias') <> 'number' THEN false
    WHEN d ? 'origem' AND (jsonb_typeof(d -> 'origem') <> 'string' OR d ->> 'origem' NOT IN ('agendada', 'manual')) THEN false
    WHEN d ? 'relatorio' AND (
      jsonb_typeof(d -> 'relatorio') <> 'object'
      OR EXISTS (SELECT 1 FROM jsonb_object_keys(d -> 'relatorio') k WHERE k NOT IN ('tipo', 'de', 'ate', 'formato'))
      OR NOT ((d -> 'relatorio') ?& ARRAY['tipo', 'de', 'ate', 'formato'])
      OR (d -> 'relatorio' ->> 'tipo') NOT IN ('mensal_cliente', 'tecnicos', 'sla', 'reaberturas')
      OR (d -> 'relatorio' ->> 'formato') NOT IN ('csv')
      OR (d -> 'relatorio' ->> 'de') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      OR (d -> 'relatorio' ->> 'ate') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    ) THEN false
    WHEN d ? 'alteracoes' AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(d -> 'alteracoes') e
      WHERE e ->> 'campo' IN ('anydesk_id', 'observacoes_internas')
        AND (e ? 'antes' OR e ? 'depois')
    ) THEN false
    ELSE true
  END
$$;

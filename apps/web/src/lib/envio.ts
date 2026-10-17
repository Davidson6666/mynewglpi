import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { ErroDaApi } from './api';

/**
 * Mutation that refreshes the given queries on success and exposes the API's per-field
 * errors (`campos`) for forms.
 */
export function useEnvio<T, R = unknown>(
  fn: (corpo: T) => Promise<R>,
  atualizar: QueryKey[],
  aoConcluir?: () => void,
) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await Promise.all(atualizar.map((queryKey) => qc.invalidateQueries({ queryKey })));
      aoConcluir?.();
    },
  });
  const campos = m.error instanceof ErroDaApi ? m.error.campos : {};
  /** General error message, only when it is not already shown next to a field. */
  const erroGeral = m.error && Object.keys(campos).length === 0 ? m.error : null;
  return { ...m, campos, erroGeral };
}

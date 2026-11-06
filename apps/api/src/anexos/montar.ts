// Builds the attachment dependencies from the environment (server only; tests inject theirs).
import type { Config } from '../config.js';
import type { DependenciasAnexos } from '../app.js';
import { criarArmazenamentoS3 } from './armazenamento.js';
import { scannerFalso, type Scanner } from './scanner.js';

export function scannerDaConfig(config: Config): Scanner | undefined {
  // Only the test double exists until David chooses the real scanner (config.ts refuses it
  // in production).
  return config.ANEXOS_SCANNER === 'falso' ? scannerFalso : undefined;
}

/** Undefined when storage or the link secret are not configured: attachment routes then answer as unavailable. */
export function montarAnexos(config: Config): DependenciasAnexos | undefined {
  if (
    !config.S3_BUCKET ||
    !config.S3_ACCESS_KEY_ID ||
    !config.S3_SECRET_ACCESS_KEY ||
    !config.ANEXOS_LINK_SECRET
  ) {
    return undefined;
  }
  return {
    armazenamento: criarArmazenamentoS3({
      endpoint: config.S3_ENDPOINT,
      regiao: config.S3_REGION,
      bucket: config.S3_BUCKET,
      pathStyle: config.S3_FORCE_PATH_STYLE === 'true',
      accessKeyId: config.S3_ACCESS_KEY_ID,
      secretAccessKey: config.S3_SECRET_ACCESS_KEY,
    }),
    linkSecret: Buffer.from(config.ANEXOS_LINK_SECRET, 'base64url'),
    envioAtivo: config.ANEXOS_ENVIO_ATIVO === 'true',
    scanner: scannerDaConfig(config),
  };
}

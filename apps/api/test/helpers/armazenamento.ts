// Test storage: the SeaweedFS from docker-compose, on a dedicated test bucket.
import { criarArmazenamentoS3 } from '../../src/anexos/armazenamento.js';

function env(nome: string): string {
  const v = process.env[nome];
  if (!v) throw new Error(`${nome} is not set`);
  return v;
}

export function armazenamentoTeste() {
  return criarArmazenamentoS3({
    endpoint: env('S3_ENDPOINT'),
    regiao: process.env.S3_REGION ?? 'us-east-1',
    bucket: env('TEST_S3_BUCKET'),
    pathStyle: true,
    accessKeyId: env('S3_ACCESS_KEY_ID'),
    secretAccessKey: env('S3_SECRET_ACCESS_KEY'),
  });
}

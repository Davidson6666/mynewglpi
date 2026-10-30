// Attachment storage on an S3-compatible service. The application uses only PutObject,
// GetObject and HeadBucket/CreateBucket (development and tests), so any compatible
// provider works (dev: SeaweedFS; production: provider in Sao Paulo, to be chosen).
// Object keys are random UUIDs (chamado_anexos.arquivo_storage_key), never the file name.
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

export interface Armazenamento {
  gravar(chave: string, conteudo: Buffer, tipo: string): Promise<void>;
  ler(chave: string): Promise<Buffer>;
  /** Removes an object (retention of the msinfo32 files). Removing one that is not there is not an error. */
  apagar(chave: string): Promise<void>;
}

export interface ConfigS3 {
  endpoint?: string;
  regiao: string;
  bucket: string;
  pathStyle: boolean;
  accessKeyId: string;
  secretAccessKey: string;
}

export function criarArmazenamentoS3(c: ConfigS3): Armazenamento & {
  garantirBucket(): Promise<void>;
} {
  const s3 = new S3Client({
    endpoint: c.endpoint,
    region: c.regiao,
    forcePathStyle: c.pathStyle,
    credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey },
  });
  return {
    async gravar(chave, conteudo, tipo) {
      await s3.send(
        new PutObjectCommand({
          Bucket: c.bucket,
          Key: chave,
          Body: conteudo,
          ContentType: tipo,
          ContentLength: conteudo.length,
        }),
      );
    },
    async ler(chave) {
      const r = await s3.send(new GetObjectCommand({ Bucket: c.bucket, Key: chave }));
      if (!r.Body) throw new Error('empty object body');
      return Buffer.from(await r.Body.transformToByteArray());
    },
    async apagar(chave) {
      await s3.send(new DeleteObjectCommand({ Bucket: c.bucket, Key: chave }));
    },
    /** Development and tests only: production buckets are created by the provider setup. */
    async garantirBucket() {
      try {
        await s3.send(new HeadBucketCommand({ Bucket: c.bucket }));
      } catch {
        await s3.send(new CreateBucketCommand({ Bucket: c.bucket }));
      }
    },
  };
}

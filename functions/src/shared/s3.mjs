import { S3Client } from '@aws-sdk/client-s3';

export const s3 = new S3Client({
  // Інакше SDK додає до підписаного URL контрольну суму порожнього тіла, і завантаження не проходить
  requestChecksumCalculation: 'WHEN_REQUIRED',
  forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true', // лише для локального емулятора S3
});
export const BUCKET = process.env.BUCKET_NAME;

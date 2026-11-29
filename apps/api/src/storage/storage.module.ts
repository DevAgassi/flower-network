import { Global, Module } from '@nestjs/common';
import { ObjectStorage } from './object-storage.js';

/**
 * Object storage (S3 API) for media. Global: inject `ObjectStorage` anywhere.
 * The client holds no open connection, so a storage outage fails only the
 * requests that need it and never the process.
 */
@Global()
@Module({
  providers: [ObjectStorage],
  exports: [ObjectStorage],
})
export class StorageModule {}

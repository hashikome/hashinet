import { Global, Module } from "@nestjs/common";
import type { AppConfig } from "../config/config.js";
import { APP_CONFIG } from "../config/config.module.js";
import { DiskFileStore, FILE_STORE, R2FileStore } from "./file-store.js";

/** The one file store, for every module that keeps images: R2 in production, on disk elsewhere. */
@Global()
@Module({
  providers: [
    {
      provide: FILE_STORE,
      inject: [APP_CONFIG],
      useFactory: ({ files }: AppConfig) =>
        files.r2 === null ? new DiskFileStore(files.storeDir) : new R2FileStore(files.r2),
    },
  ],
  exports: [FILE_STORE],
})
export class FilesModule {}

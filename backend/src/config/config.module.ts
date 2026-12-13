import { Global, Module } from '@nestjs/common';
import { loadConfig, type AppConfig } from './app-config';
import { loadEnvFile } from './load-env';
import { SettingsService } from './settings.service';

export const APP_CONFIG = 'APP_CONFIG';

@Global()
@Module({
  providers: [
    {
      provide: APP_CONFIG,
      useFactory: (): AppConfig => {
        loadEnvFile();
        return loadConfig(process.env);
      },
    },
    SettingsService,
  ],
  exports: [APP_CONFIG, SettingsService],
})
export class ConfigModule {}

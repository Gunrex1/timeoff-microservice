import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { BalancesModule } from './balances/balances.module';
import { SyncModule } from './sync/sync.module';
import { TimeOffRequestsModule } from './timeoff-requests/timeoff-requests.module';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      useFactory: async () => {
        const dataDir = join(process.cwd(), 'data');
        if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });

        return {
          type: 'sqljs',
          location: process.env.DB_LOCATION ?? join(dataDir, 'timeoff.sqlite'),
          autoSave: true,
          synchronize: true,
          logging: false,
          entities: [join(__dirname, '**/*.entity{.ts,.js}')],
        };
      },
    }),
    BalancesModule,
    TimeOffRequestsModule,
    SyncModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}

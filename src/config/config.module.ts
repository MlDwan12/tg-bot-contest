import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { validationSchema } from './validation.schema';
import { ThrottlerModule } from '@nestjs/throttler';
import { HttpOnlyThrottlerGuard } from 'src/common/guards/http-only-throttler.guard';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppImports } from './modules';
import { ScheduleModule } from '@nestjs/schedule';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath:
        process.env.NODE_ENV === 'production'
          ? '.env.production'
          : ['.env.local', `.env.${process.env.NODE_ENV || 'development'}`],
      expandVariables: true,
      cache: true,
      validationSchema: validationSchema,
    }),
    // Глобальный лимит: 600 запросов в минуту с одного IP.
    // ttl в МИЛЛИСЕКУНДАХ (throttler ≥5): было «60» = 60 мс, лимит фактически не работал.
    // 600, а не 100: за мобильным CGNAT с одного IP выходят тысячи людей (мини-апп).
    // IP клиента — из X-Forwarded-For от nginx (main.ts: trust proxy).
    // Чтобы он реально работал — ниже добавлен APP_GUARD с ThrottlerGuard.
    ThrottlerModule.forRoot({
      throttlers: [
        {
          name: 'global',
          ttl: 60_000,
          limit: 600,
        },
      ],
    }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        return {
          type: 'postgres' as const,
          host: configService.get<string>('DATABASE_HOST'),
          port: configService.get<number>('DATABASE_PORT'),
          username: configService.get<string>('DATABASE_USER'),
          password: configService.get<string>('DATABASE_PASSWORD'),
          database: configService.get<string>('DATABASE_NAME'),
          schema: configService.get<string>('DATABASE_SCHEMA', 'public'),
          extra: {
            max: 40,
            min: 5,
            idleTimeoutMillis: 60000,
            connectionTimeoutMillis: 1000,
          },
          autoLoadEntities: true,
          synchronize: false,

          // logging:
          //   configService.get('NODE_ENV') !== 'production'
          //     ? ['query', 'error']
          //     : ['error'],

          // Миграции — запускаем вручную (не автозапуск)
          migrations: [__dirname + '/migrations/*{.ts,.js}'],
          migrationsRun: false, // true только если хочешь автозапуск при старте (редко)
        };
      },
    }),
    ScheduleModule.forRoot(),
    ...AppImports,
  ],
  providers: [
    // APP_GUARD — это специальный токен NestJS для глобальных guard'ов.
    // Применяется ко ВСЕМ обработчикам, а не только к HTTP-роутам: базовый
    // ThrottlerGuard накрывал и листенеры Telegraf и ронял их (см.
    // HttpOnlyThrottlerGuard). На конкретных роутах можно переопределить
    // через @Throttle() или отключить через @SkipThrottle().
    {
      provide: APP_GUARD,
      useClass: HttpOnlyThrottlerGuard,
    },
  ],
})
export class AppConfigModule {}

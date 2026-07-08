import { Global, Module } from '@nestjs/common';
import {
  EXCHANGE_RATE_PROVIDER,
  MockExchangeRateProvider,
} from './exchange-rate.provider';

@Global()
@Module({
  providers: [
    {
      provide: EXCHANGE_RATE_PROVIDER,
      useClass: MockExchangeRateProvider,
    },
  ],
  exports: [EXCHANGE_RATE_PROVIDER],
})
export class CurrencyModule {}

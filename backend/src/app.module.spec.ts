import { Test } from '@nestjs/testing';
import { AppModule } from './app.module';

describe('AppModule', () => {
  it('compiles', async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    expect(mod).toBeDefined();
  });

  it('runs in IST', () => {
    expect(process.env.TZ).toBe('Asia/Kolkata');
    expect(new Date('2026-12-13T00:00:00Z').getHours()).toBe(5);
  });
});

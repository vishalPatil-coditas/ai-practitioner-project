describe('runtime', () => {
  it('runs in IST', () => {
    expect(process.env.TZ).toBe('Asia/Kolkata');
    expect(new Date('2026-12-13T00:00:00Z').getHours()).toBe(5);
  });
});

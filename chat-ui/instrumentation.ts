export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./app/api/chat/telemetry.mjs')
    if (process.env.CHAT_EXECUTION_MODE === 'a2a') {
      const { getUiValidationBudget } = await import('./app/api/chat/validation-runtime.mjs')
      getUiValidationBudget()
    }
  }
}

/** kubectl exec -i entry point: bounded stdin only; never grant/identity bytes in argv. */
import { requestRuntimeControl } from './validation-runtime-control.mjs'
try {
  const [directory, ...extra] = process.argv.slice(2)
  if (!directory || extra.length) throw new Error('invalid')
  let bytes = Buffer.alloc(0)
  for await (const chunk of process.stdin) {
    bytes = Buffer.concat([bytes, chunk])
    if (bytes.length > 16384) throw new Error('invalid')
  }
  const result = await requestRuntimeControl(directory, JSON.parse(bytes.toString('utf8')))
  process.stdout.write(JSON.stringify(result) + '\n')
} catch {
  process.stdout.write(JSON.stringify({ schema: 'e2e.runtime-control-result/v1', status: 'STOP', reason: 'validation_control_unconfirmed' }) + '\n')
  process.exitCode = 1
}

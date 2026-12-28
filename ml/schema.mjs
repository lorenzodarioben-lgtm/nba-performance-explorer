import { z } from 'zod';
import { writeFileSync } from 'node:fs';
import {
  PredictionBundleSchema,
  ScenarioResultSchema,
  ScenarioRequestSchema,
} from '@nba-performance-explorer/contracts';
for (const [name, schema] of Object.entries({
  bundle: PredictionBundleSchema,
  result: ScenarioResultSchema,
  request: ScenarioRequestSchema,
})) {
  writeFileSync(
    new URL('./' + name + '.schema.json', import.meta.url),
    JSON.stringify(z.toJSONSchema(schema, { io: 'input' }), null, 2) + '\n',
  );
}

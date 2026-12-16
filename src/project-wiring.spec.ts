import {createHash} from 'node:crypto';
import {existsSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {describe, expect, it} from 'vitest';

import {PROJECT_ROOT, loadFunctionDefinitions, readProjectFile} from './shared/testing/test-helpers';

/**
 * Checks that span the whole project rather than one file: the function definitions, the request
 * schemas and the files they point to. This is the one test with no source file beside it.
 */
describe('project configuration', () => {
  const allFunctions = {
    ...loadFunctionDefinitions('items.yml'),
    ...loadFunctionDefinitions('docs.yml'),
    ...loadFunctionDefinitions('system.yml'),
  };

  it('every function points to a handler file that exists and exports "handler"', () => {
    for (const [functionName, functionDefinition] of Object.entries(allFunctions)) {
      const [modulePath, exportName] = functionDefinition.handler.split(/\.(?=[^.]+$)/);

      expect(exportName, `${functionName} exports "handler"`).toBe('handler');
      expect(existsSync(path.join(PROJECT_ROOT, `${modulePath}.ts`)), `${modulePath}.ts exists (${functionName})`).toBe(
        true,
      );
    }
  });

  it('committed JSON schemas are in sync with their request interfaces', () => {
    const schemaEntries = [
      ...readProjectFile('scripts/schema-generator.sh').matchAll(/^\s*"(src\/[^":]+):[^":]+:(src\/[^"]+)"/gm),
    ];
    expect(schemaEntries.length, 'schema-generator.sh lists the schemas').toBeGreaterThanOrEqual(2);

    for (const [, interfacePath, schemaPath] of schemaEntries) {
      const interfaceHash = createHash('md5')
        .update(readFileSync(path.join(PROJECT_ROOT, interfacePath)))
        .digest('hex');

      expect(
        readProjectFile(`${schemaPath}.md5`).trim(),
        `${schemaPath} is stale — run "npm run schema" and commit the schema and its .md5`,
      ).toBe(interfaceHash);
    }
  });

  it('request schemas accept the headers API Gateway forwards', () => {
    const schemaEntries = [
      ...readProjectFile('scripts/schema-generator.sh').matchAll(/:(src\/[^"]+schemaValidator\.json)"/g),
    ];

    for (const [, schemaPath] of schemaEntries) {
      const requestSchema = JSON.parse(readProjectFile(schemaPath)) as {
        properties: {headers?: {additionalProperties?: unknown}};
      };

      expect(
        requestSchema.properties.headers?.additionalProperties,
        `${schemaPath} would reject host, user-agent and every other ordinary header`,
      ).not.toBe(false);
    }
  });
});

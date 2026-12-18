import { describe, effect, expect } from '@effect/vitest'
import {
  ConfigProvider,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Redacted,
} from 'effect'

import {
  ActionInputs,
  defaultDeployTimeoutSeconds,
  inputVariables,
} from '#action-inputs.config.ts'

const validInputs = {
  [inputVariables.apiUrl]: 'https://dokploy.example.com/api',
  [inputVariables.apiKey]: 'test-dokploy-api-key',
  [inputVariables.manifest]: 'deploy/dokploy.yml',
  [inputVariables.mode]: 'plan',
  [inputVariables.environment]: 'production',
}

function layerWithEnvironment(values: Record<string, string>) {
  return ActionInputs.layer.pipe(
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(values))),
  )
}

const pullRequestInputs = {
  ...validInputs,
  [inputVariables.token]: 'test-forge-token',
  [inputVariables.prComment]: 'true',
  [inputVariables.forgeApiUrl]: 'https://api.github.com',
  [inputVariables.repository]: 'coremantle/demo',
  [inputVariables.pullRequest]: '12',
}

describe('ActionInputs on a forge', () => {
  effect('should decode the token and the pull request context', () =>
    Effect.gen(function* () {
      // Given: the inputs of a run on a pull request
      const environment = pullRequestInputs

      // When: reading the inputs
      const inputs = yield* ActionInputs.pipe(
        Effect.provide(layerWithEnvironment(environment)),
      )

      // Then: each one is decoded, the token redacted
      expect(Option.map(inputs.token, Redacted.value)).toEqual(
        Option.some('test-forge-token'),
      )
      expect(inputs.prComment).toBe(true)
      expect(Option.map(inputs.forge.apiUrl, ({ host }) => host)).toEqual(
        Option.some('api.github.com'),
      )
      expect(inputs.forge.repository).toEqual(Option.some('coremantle/demo'))
      expect(inputs.forge.pullRequest).toEqual(Option.some(12))
    }),
  )

  effect('should read a blank pull request number as no pull request', () =>
    Effect.gen(function* () {
      // Given: a push event, where the composite step passes an empty number
      const environment = {
        ...pullRequestInputs,
        [inputVariables.pullRequest]: '',
        [inputVariables.token]: '',
      }

      // When: reading the inputs
      const inputs = yield* ActionInputs.pipe(
        Effect.provide(layerWithEnvironment(environment)),
      )

      // Then: there is no pull request and no token
      expect(inputs.forge.pullRequest).toEqual(Option.none())
      expect(inputs.token).toEqual(Option.none())
    }),
  )

  effect('should default to commenting when the forge inputs are absent', () =>
    Effect.gen(function* () {
      // Given: a local run, with only the five Dokploy inputs
      const environment = validInputs

      // When: reading the inputs
      const inputs = yield* ActionInputs.pipe(
        Effect.provide(layerWithEnvironment(environment)),
      )

      // Then: nothing about the forge is known
      expect(inputs.prComment).toBe(true)
      expect(inputs.forge.apiUrl).toEqual(Option.none())
      expect(inputs.forge.pullRequest).toEqual(Option.none())
    }),
  )

  effect('should refuse a pr-comment other than true or false', () =>
    Effect.gen(function* () {
      // Given: a misspelt switch
      const environment = {
        ...pullRequestInputs,
        [inputVariables.prComment]: 'yes',
      }

      // When: reading the inputs
      const outcome = yield* Effect.exit(
        ActionInputs.pipe(Effect.provide(layerWithEnvironment(environment))),
      )

      // Then: the action fails instead of guessing
      expect(Exit.isFailure(outcome)).toBe(true)
    }),
  )

  effect('should trim pr-comment like every other input', () =>
    Effect.gen(function* () {
      // Given: a templated value with a trailing space
      const environment = {
        ...pullRequestInputs,
        [inputVariables.prComment]: 'false ',
      }

      // When: reading the inputs
      const inputs = yield* ActionInputs.pipe(
        Effect.provide(layerWithEnvironment(environment)),
      )

      // Then: it reads as false
      expect(inputs.prComment).toBe(false)
    }),
  )

  effect('should accept a forge served over http, so apply still runs', () =>
    Effect.gen(function* () {
      // Given: a self-hosted Forgejo over http
      const environment = {
        ...pullRequestInputs,
        [inputVariables.forgeApiUrl]: 'http://forge.example.com/api/v1',
      }

      // When: reading the inputs
      const inputs = yield* ActionInputs.pipe(
        Effect.provide(layerWithEnvironment(environment)),
      )

      // Then: the URL is kept; commenting is what refuses it
      expect(
        Option.map(inputs.forge.apiUrl, ({ protocol }) => protocol),
      ).toEqual(Option.some('http:'))
    }),
  )

  effect('should refuse a pull request number that is not a number', () =>
    Effect.gen(function* () {
      // Given: a garbled number
      const environment = {
        ...pullRequestInputs,
        [inputVariables.pullRequest]: '12abc',
      }

      // When: reading the inputs
      const outcome = yield* Effect.exit(
        ActionInputs.pipe(Effect.provide(layerWithEnvironment(environment))),
      )

      // Then: the action fails
      expect(Exit.isFailure(outcome)).toBe(true)
    }),
  )
})

describe('ActionInputs', () => {
  effect('should decode the five inputs the composite step passes', () =>
    Effect.gen(function* () {
      // Given: every input set to a valid value
      const environment = {
        ...validInputs,
        [inputVariables.mode]: 'apply',
        [inputVariables.environment]: 'staging',
      }

      // When: reading the inputs
      const inputs = yield* ActionInputs.pipe(
        Effect.provide(layerWithEnvironment(environment)),
      )

      // Then: each one is decoded to its type
      expect(inputs.apiUrl.host).toBe('dokploy.example.com')
      expect(Redacted.value(inputs.apiKey)).toBe('test-dokploy-api-key')
      expect(inputs.manifest).toBe('deploy/dokploy.yml')
      expect(inputs.mode).toBe('apply')
      expect(inputs.environment).toBe('staging')
    }),
  )

  effect('should never render the api key when the inputs are printed', () =>
    Effect.gen(function* () {
      // Given: valid inputs
      const environment = validInputs

      // When: reading the inputs and printing the key
      const inputs = yield* ActionInputs.pipe(
        Effect.provide(layerWithEnvironment(environment)),
      )

      // Then: the printed form hides the value
      expect(String(inputs.apiKey)).not.toContain('test-dokploy-api-key')
    }),
  )

  effect('should refuse a mode other than plan or apply', () =>
    Effect.gen(function* () {
      // Given: a misspelt mode
      const environment = { ...validInputs, [inputVariables.mode]: 'deploy' }

      // When: reading the inputs
      const outcome = yield* Effect.exit(
        ActionInputs.pipe(Effect.provide(layerWithEnvironment(environment))),
      )

      // Then: the action fails instead of guessing a mode
      expect(Exit.isFailure(outcome)).toBe(true)
    }),
  )

  effect('should refuse an api url that is not a url', () =>
    Effect.gen(function* () {
      // Given: a host name without a scheme
      const environment = {
        ...validInputs,
        [inputVariables.apiUrl]: 'dokploy.example.com',
      }

      // When: reading the inputs
      const outcome = yield* Effect.exit(
        ActionInputs.pipe(Effect.provide(layerWithEnvironment(environment))),
      )

      // Then: the action fails before calling anything
      expect(Exit.isFailure(outcome)).toBe(true)
    }),
  )

  effect('should refuse a blank api key', () =>
    Effect.gen(function* () {
      // Given: a caller whose secret is missing, so the input arrives blank
      const environment = { ...validInputs, [inputVariables.apiKey]: '  ' }

      // When: reading the inputs
      const outcome = yield* Effect.exit(
        ActionInputs.pipe(Effect.provide(layerWithEnvironment(environment))),
      )

      // Then: the action fails instead of calling Dokploy unauthenticated
      expect(Exit.isFailure(outcome)).toBe(true)
    }),
  )

  effect('should refuse an api url that is not https', () =>
    Effect.gen(function* () {
      // Given: a plain http url, which would send the key in clear text
      const environment = {
        ...validInputs,
        [inputVariables.apiUrl]: 'http://dokploy.example.com/api',
      }

      // When: reading the inputs
      const outcome = yield* Effect.exit(
        ActionInputs.pipe(Effect.provide(layerWithEnvironment(environment))),
      )

      // Then: the action fails before calling anything
      expect(Exit.isFailure(outcome)).toBe(true)
    }),
  )

  effect('should refuse an api key spanning several lines', () =>
    Effect.gen(function* () {
      // Given: a secret pasted with a line break inside it
      const environment = {
        ...validInputs,
        [inputVariables.apiKey]: 'first-half\nsecond-half',
      }

      // When: reading the inputs
      const outcome = yield* Effect.exit(
        ActionInputs.pipe(Effect.provide(layerWithEnvironment(environment))),
      )

      // Then: the action fails, so no half of the key can escape the mask
      expect(Exit.isFailure(outcome)).toBe(true)
    }),
  )

  effect('should trim the line break a pasted secret often ends with', () =>
    Effect.gen(function* () {
      // Given: a key stored with a trailing newline
      const environment = {
        ...validInputs,
        [inputVariables.apiKey]: 'test-dokploy-api-key\n',
      }

      // When: reading the inputs
      const inputs = yield* ActionInputs.pipe(
        Effect.provide(layerWithEnvironment(environment)),
      )

      // Then: the key is kept without it
      expect(Redacted.value(inputs.apiKey)).toBe('test-dokploy-api-key')
    }),
  )

  effect('should refuse a manifest path holding a line break', () =>
    Effect.gen(function* () {
      // Given: a path that would print a workflow command on its own line
      const environment = {
        ...validInputs,
        [inputVariables.manifest]: 'deploy/dokploy.yml\n::warning::injected',
      }

      // When: reading the inputs
      const outcome = yield* Effect.exit(
        ActionInputs.pipe(Effect.provide(layerWithEnvironment(environment))),
      )

      // Then: the action fails before logging the path
      expect(Exit.isFailure(outcome)).toBe(true)
    }),
  )

  effect('should refuse an environment name that is not a manifest key', () =>
    Effect.gen(function* () {
      // Given: an environment typed with a capital and a space
      const environment = {
        ...validInputs,
        [inputVariables.environment]: 'Prod env',
      }

      // When: reading the inputs
      const outcome = yield* Effect.exit(
        ActionInputs.pipe(Effect.provide(layerWithEnvironment(environment))),
      )

      // Then: the action fails before reading the manifest
      expect(Exit.isFailure(outcome)).toBe(true)
    }),
  )
})

const sha = '2F0BE93668D4E0F84DA0E89A01A8A084A743B08B'

describe('ActionInputs of the deploy', () => {
  effect('should deploy, with the default timeout, when nothing is set', () =>
    Effect.gen(function* () {
      // Given: a local run, without the deploy inputs nor an output file
      const environment = validInputs

      // When: reading the inputs
      const inputs = yield* ActionInputs.pipe(
        Effect.provide(layerWithEnvironment(environment)),
      )

      // Then: apply deploys, without a commit to check, waiting up to the default
      expect(inputs.deploy).toBe(true)
      expect(inputs.commit).toEqual(Option.none())
      expect(Duration.toSeconds(inputs.deployTimeout)).toBe(
        defaultDeployTimeoutSeconds,
      )
      expect(inputs.outputFile).toEqual(Option.none())
    }),
  )

  effect('should not take a local run for a runner', () =>
    Effect.gen(function* () {
      // Given: a local run, without the variables a runner sets
      const environment = validInputs

      // When: reading the inputs
      const inputs = yield* ActionInputs.pipe(
        Effect.provide(layerWithEnvironment(environment)),
      )

      // Then: the run is not on a runner
      expect(inputs.onRunner).toBe(false)
    }),
  )

  effect('should recognise a GitHub or a Forgejo runner', () =>
    Effect.gen(function* () {
      // Given: the variable each kind of runner sets
      const github = { ...validInputs, [inputVariables.githubActions]: 'true' }
      const forgejo = {
        ...validInputs,
        [inputVariables.forgejoActions]: 'true',
      }
      const both = {
        ...validInputs,
        [inputVariables.githubActions]: 'false',
        [inputVariables.forgejoActions]: ' true ',
      }
      const neither = {
        ...validInputs,
        [inputVariables.githubActions]: 'false',
        [inputVariables.forgejoActions]: 'false',
      }

      // When: reading the inputs of each run
      const runs = yield* Effect.all(
        [github, forgejo, both, neither].map((environment) =>
          ActionInputs.pipe(Effect.provide(layerWithEnvironment(environment))),
        ),
      )

      // Then: either variable set to true marks a runner, and only that
      expect(runs.map(({ onRunner }) => onRunner)).toEqual([
        true,
        true,
        true,
        false,
      ])
    }),
  )

  effect('should decode the deploy inputs the composite step passes', () =>
    Effect.gen(function* () {
      // Given: a run on a forge with every deploy input set
      const environment = {
        ...validInputs,
        [inputVariables.deploy]: 'false ',
        [inputVariables.commit]: ` ${sha}`,
        [inputVariables.deployTimeout]: '600',
        [inputVariables.queueTimeout]: ' 3600',
        [inputVariables.outputFile]: '/runner/_temp/output',
      }

      // When: reading the inputs
      const inputs = yield* ActionInputs.pipe(
        Effect.provide(layerWithEnvironment(environment)),
      )

      // Then: each one is decoded, the commit lowercased
      expect(inputs.deploy).toBe(false)
      expect(inputs.commit).toEqual(Option.some(sha.toLowerCase()))
      expect(Duration.toSeconds(inputs.deployTimeout)).toBe(600)
      expect(Option.map(inputs.queueTimeout, Duration.toSeconds)).toEqual(
        Option.some(3600),
      )
      expect(inputs.outputFile).toEqual(Option.some('/runner/_temp/output'))
    }),
  )

  effect('should read a blank commit as no commit to check', () =>
    Effect.gen(function* () {
      // Given: a caller turning the check off
      const environment = { ...validInputs, [inputVariables.commit]: '' }

      // When: reading the inputs
      const inputs = yield* ActionInputs.pipe(
        Effect.provide(layerWithEnvironment(environment)),
      )

      // Then: there is no commit
      expect(inputs.commit).toEqual(Option.none())
    }),
  )

  effect('should refuse a short commit sha', () =>
    Effect.gen(function* () {
      // Given: an abbreviated sha, which Dokploy never records
      const environment = { ...validInputs, [inputVariables.commit]: '2f0be93' }

      // When: reading the inputs
      const outcome = yield* Effect.exit(
        ActionInputs.pipe(Effect.provide(layerWithEnvironment(environment))),
      )

      // Then: the action fails before calling Dokploy
      expect(Exit.isFailure(outcome)).toBe(true)
    }),
  )

  effect('should read a blank queue timeout as no separate queue budget', () =>
    Effect.gen(function* () {
      // Given: the input left at its default
      const environment = { ...validInputs, [inputVariables.queueTimeout]: '' }

      // When: reading the inputs
      const inputs = yield* ActionInputs.pipe(
        Effect.provide(layerWithEnvironment(environment)),
      )

      // Then: deploy-timeout covers the queue, as before
      expect(inputs.queueTimeout).toEqual(Option.none())
    }),
  )

  effect('should refuse a queue timeout that is not a positive integer', () =>
    Effect.gen(function* () {
      // Given: a queue timeout of zero
      const environment = { ...validInputs, [inputVariables.queueTimeout]: '0' }

      // When: reading the inputs
      const outcome = yield* Effect.exit(
        ActionInputs.pipe(Effect.provide(layerWithEnvironment(environment))),
      )

      // Then: the action fails instead of never waiting
      expect(Exit.isFailure(outcome)).toBe(true)
    }),
  )

  effect('should refuse a deploy timeout that is not a positive integer', () =>
    Effect.gen(function* () {
      // Given: a timeout written with a unit
      const environment = {
        ...validInputs,
        [inputVariables.deployTimeout]: '10m',
      }

      // When: reading the inputs
      const outcome = yield* Effect.exit(
        ActionInputs.pipe(Effect.provide(layerWithEnvironment(environment))),
      )

      // Then: the action fails instead of guessing
      expect(Exit.isFailure(outcome)).toBe(true)
    }),
  )

  effect('should refuse a deploy other than true or false', () =>
    Effect.gen(function* () {
      // Given: a misspelt switch
      const environment = { ...validInputs, [inputVariables.deploy]: 'no' }

      // When: reading the inputs
      const outcome = yield* Effect.exit(
        ActionInputs.pipe(Effect.provide(layerWithEnvironment(environment))),
      )

      // Then: the action fails instead of guessing
      expect(Exit.isFailure(outcome)).toBe(true)
    }),
  )

  effect('should decode version-env, trimmed', () =>
    Effect.gen(function* () {
      // Given: a caller opting in to the version line
      const environment = {
        ...validInputs,
        [inputVariables.versionEnv]: ' APP_VERSION ',
      }

      // When: reading the inputs
      const inputs = yield* ActionInputs.pipe(
        Effect.provide(layerWithEnvironment(environment)),
      )

      // Then: the variable name is kept
      expect(inputs.versionEnv).toEqual(Option.some('APP_VERSION'))
    }),
  )

  effect('should read a blank or absent version-env as off', () =>
    Effect.gen(function* () {
      // Given: the composite step passing the default, empty, and a local run without it
      const blank = { ...validInputs, [inputVariables.versionEnv]: '' }

      // When: reading the inputs
      const inputs = yield* Effect.all([
        ActionInputs.pipe(Effect.provide(layerWithEnvironment(blank))),
        ActionInputs.pipe(Effect.provide(layerWithEnvironment(validInputs))),
      ])

      // Then: no version line is written
      expect(inputs.map(({ versionEnv }) => versionEnv)).toEqual([
        Option.none(),
        Option.none(),
      ])
    }),
  )

  effect('should refuse a version-env that is not a variable name', () =>
    Effect.gen(function* () {
      // Given: a whole assignment instead of a name
      const environment = {
        ...validInputs,
        [inputVariables.versionEnv]: 'APP_VERSION=dev',
      }

      // When: reading the inputs
      const outcome = yield* Effect.exit(
        ActionInputs.pipe(Effect.provide(layerWithEnvironment(environment))),
      )

      // Then: the action fails instead of guessing
      expect(Exit.isFailure(outcome)).toBe(true)
    }),
  )

  effect('should decode the OpenBao url and token, the token redacted', () =>
    Effect.gen(function* () {
      // Given: an openbao-token and its url
      const environment = {
        ...validInputs,
        [inputVariables.openbaoUrl]: 'https://bao.example.com',
        [inputVariables.openbaoToken]: ' test-openbao-token\n',
      }

      // When: reading the inputs
      const inputs = yield* ActionInputs.pipe(
        Effect.provide(layerWithEnvironment(environment)),
      )

      // Then: both are decoded, the token trimmed and redacted
      expect(
        Option.map(inputs.openbao, ({ url, token }) => [
          url.host,
          Redacted.value(token),
        ]),
      ).toEqual(Option.some(['bao.example.com', 'test-openbao-token']))
      expect(String(inputs.openbao)).not.toContain('test-openbao-token')
    }),
  )

  effect('should read a blank openbao-token as no OpenBao check', () =>
    Effect.gen(function* () {
      // Given: the composite step passing empty OpenBao inputs
      const environment = {
        ...validInputs,
        [inputVariables.openbaoUrl]: '',
        [inputVariables.openbaoToken]: '',
      }

      // When: reading the inputs
      const inputs = yield* ActionInputs.pipe(
        Effect.provide(layerWithEnvironment(environment)),
      )

      // Then: the check is off, the url not even read
      expect(inputs.openbao).toEqual(Option.none())
    }),
  )

  for (const url of ['', 'http://bao.example.com', 'not a url']) {
    effect(
      `should refuse an openbao-token with the url ${JSON.stringify(url)}`,
      () =>
        Effect.gen(function* () {
          // Given: a token without an https url to send it to
          const environment = {
            ...validInputs,
            [inputVariables.openbaoUrl]: url,
            [inputVariables.openbaoToken]: 'test-openbao-token',
          }

          // When: reading the inputs
          const outcome = yield* Effect.exit(
            ActionInputs.pipe(
              Effect.provide(layerWithEnvironment(environment)),
            ),
          )

          // Then: the action fails before sending the token anywhere
          expect(Exit.isFailure(outcome)).toBe(true)
        }),
    )
  }
})

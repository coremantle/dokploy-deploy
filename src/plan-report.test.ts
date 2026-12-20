import { describe, expect, it } from '@effect/vitest'
import { Effect, Option } from 'effect'

import type { DeploymentPlan } from '#deployment-planner.ts'
import { DeploymentPlanner } from '#deployment-planner.ts'
import type { DesiredDomain } from '#domains/desired-domains.ts'
import { planMarker, renderPlanReport } from '#plan-report.ts'

const basePlan = Effect.runSync(DeploymentPlanner.buildTestService().plan)

const web: DesiredDomain = {
  host: 'app.demo.example.com',
  serviceName: 'web',
  port: 3000,
  path: '/',
  https: true,
  certificateType: 'letsencrypt',
}

const changedPlan: DeploymentPlan = {
  ...basePlan,
  changes: {
    env: {
      drift: true,
      added: ['GREETING'],
      changed: ['MESSAGE'],
      removed: ['LEGACY_TOKEN'],
    },
    domains: {
      create: [web],
      update: [
        {
          domainId: 'domain-api',
          desired: { ...web, host: 'api.demo.example.com', port: 4000 },
          fields: ['port'],
        },
      ],
      delete: [
        {
          domainId: 'domain-old',
          host: 'old.demo.example.com',
          path: '/',
          port: null,
          serviceName: null,
          https: false,
          certificateType: 'none',
        },
      ],
      unchanged: [],
    },
  },
}

describe('renderPlanReport', () => {
  it('should start with the marker of the environment', () => {
    // Given: a plan for production
    const plan = basePlan

    // When: rendering the report
    const report = renderPlanReport(plan)

    // Then: the comment can be found again on the next run
    expect(report.startsWith(planMarker(plan))).toBe(true)
  })

  it('should say that apply would change nothing', () => {
    // Given: a plan without changes
    const plan = basePlan

    // When: rendering the report
    const report = renderPlanReport(plan)

    // Then: both sections say no change
    expect(report).toContain('`apply` would change nothing.')
    expect(report.match(/No change\./gu)).toHaveLength(2)
  })

  it('should list every key and domain change', () => {
    // Given: a plan with changes
    const plan = changedPlan

    // When: rendering the report
    const report = renderPlanReport(plan)

    // Then: each change has its row
    expect(report).toContain('| add | `GREETING` |')
    expect(report).toContain('| change | `MESSAGE` |')
    expect(report).toContain('| remove | `LEGACY_TOKEN` |')
    expect(report).toContain(
      '| create | `https://app.demo.example.com/` | `web:3000` |',
    )
    expect(report).toContain(
      '| update (port) | `https://api.demo.example.com/` | `web:4000` |',
    )
    expect(report).toContain(
      '| delete | `http://old.demo.example.com/` | `?:?` |',
    )
  })

  it('should say that a manifest without domains has no public host', () => {
    // Given: a plan with no declared domain and nothing on the compose
    const plan: DeploymentPlan = { ...basePlan, domains: [] }

    // When: rendering the report
    const report = renderPlanReport(plan)

    // Then: the domains section says no change and why there is no route
    expect(report).toContain('`apply` would change nothing.')
    expect(report).toContain(
      '#### Domains\n\nNo change.\n\nThe manifest declares no domain: the service has no public host',
    )
  })

  it('should list the deletions when the manifest declares no domain', () => {
    // Given: no declared domain, and a domain left on the compose in Dokploy
    const plan: DeploymentPlan = {
      ...changedPlan,
      domains: [],
      changes: {
        ...changedPlan.changes,
        domains: { ...changedPlan.changes.domains, create: [], update: [] },
      },
    }

    // When: rendering the report
    const report = renderPlanReport(plan)

    // Then: the deletion has its row and the note explains it
    expect(report).toContain(
      '| delete | `http://old.demo.example.com/` | `?:?` |',
    )
    expect(report).toContain(
      '`apply` deletes any domain the compose has in Dokploy.',
    )
  })

  it('should not add the no-domain note when the manifest declares domains', () => {
    // Given: a plan with a declared domain
    const plan: DeploymentPlan = { ...changedPlan, domains: [web] }

    // When: rendering the report
    const report = renderPlanReport(plan)

    // Then: no note about a missing public host
    expect(report).not.toContain('declares no domain')
  })

  it('should keep a hostile name from breaking out of its cell', () => {
    // Given: a key name read back from Dokploy with markdown in it
    const plan: DeploymentPlan = {
      ...changedPlan,
      changes: {
        ...changedPlan.changes,
        env: { drift: true, added: [], changed: [], removed: ['A|`<b>`'] },
      },
    }

    // When: rendering the report
    const report = renderPlanReport(plan)

    // Then: the pipe is escaped and the backticks neutralised
    expect(report).toContain("| remove | `A\\|'<b>'` |")
  })

  it('should warn that apply refuses allowedMethods', () => {
    // Given: a domain restricting its methods
    const plan: DeploymentPlan = {
      ...basePlan,
      unsupported: ['app.demo.example.com/'],
    }

    // When: rendering the report
    const report = renderPlanReport(plan)

    // Then: the warning names the route
    expect(report).toContain(
      '`allowedMethods` is set on `app.demo.example.com/`',
    )
    expect(report).toContain('`apply` would refuse this manifest.')
  })

  it('should warn about router hosts that are not domains', () => {
    // Given: an allow-list router left on a renamed host
    const plan: DeploymentPlan = {
      ...basePlan,
      strayRouterHosts: [
        {
          service: 'storage',
          router: 'assets-methods-web',
          host: 'assets-old.demo.example.com',
        },
      ],
    }

    // When: rendering the report
    const report = renderPlanReport(plan)

    // Then: the warning names the host, the router and the service, and apply is not refused
    expect(report).toContain(
      'route hosts that no environment of the manifest declares as a domain: `assets-old.demo.example.com` (router `assets-methods-web` of service `storage`)',
    )
    expect(report).toContain('`apply` would change nothing.')
  })

  it('should not warn when every router host is a domain', () => {
    // Given: a plan without stray router hosts
    const plan = basePlan

    // When: rendering the report
    const report = renderPlanReport(plan)

    // Then: there is no warning
    expect(report).not.toContain('[!WARNING]')
  })

  it('should show the version line the action writes', () => {
    // Given: a plan with version-env, whose commit changed since the last apply
    const plan: DeploymentPlan = {
      ...basePlan,
      version: Option.some({ key: 'APP_VERSION', value: '0123456789ab' }),
      changes: {
        ...basePlan.changes,
        env: { drift: true, added: [], changed: ['APP_VERSION'], removed: [] },
      },
    }

    // When: rendering the report
    const report = renderPlanReport(plan)

    // Then: the key change and the value written are both shown
    expect(report).toContain('| change | `APP_VERSION` |')
    expect(report).toContain(
      '`APP_VERSION` is set to `0123456789ab`, the short sha of the `commit` input',
    )
  })

  it('should not mention a version when version-env is off', () => {
    // Given: a plan without version-env
    const plan = basePlan

    // When: rendering the report
    const report = renderPlanReport(plan)

    // Then: no version line is announced
    expect(report).not.toContain('short sha')
  })

  it('should name the OpenBao providers and whether metadata was checked', () => {
    // Given: a plan on OpenBao references, without an openbao-token
    const plan: DeploymentPlan = {
      ...basePlan,
      secrets: {
        kind: 'openbao',
        metadataChecked: false,
        providers: [
          {
            name: 'demo-prod',
            mount: 'demo',
            references: ['prod/hello:MESSAGE'],
          },
        ],
      },
    }

    // When: rendering the report
    const report = renderPlanReport(plan)

    // Then: the provider, its mount and the missing metadata check are stated
    expect(report).toContain(
      'Secrets: OpenBao references through `demo-prod` (mount `demo`); no `openbao-token`, so OpenBao metadata was not checked.',
    )
  })

  it('should name the plain values the manifest writes', () => {
    // Given: a plan with two plain values
    const plan: DeploymentPlan = {
      ...basePlan,
      plainKeys: ['APP_ENVIRONMENT', 'PUBLIC_APP_URL'],
    }

    // When: rendering the report
    const report = renderPlanReport(plan)

    // Then: the keys are named, never as secrets
    expect(report).toContain(
      "Plain values, written as the manifest's `env` gives them (not secrets): `APP_ENVIRONMENT`, `PUBLIC_APP_URL`.",
    )
  })

  it('should not mention plain values when the manifest has none', () => {
    // Given: a plan without plain values
    const plan = basePlan

    // When: rendering the report
    const report = renderPlanReport(plan)

    // Then: no plain value line is printed
    expect(report).not.toContain('Plain values')
  })

  it('should warn about references the provider listing could not show', () => {
    // Given: references left unverified by a truncated listing
    const plan: DeploymentPlan = {
      ...basePlan,
      unverifiedReferences: ['demo-prod:prod/hello:MESSAGE'],
    }

    // When: rendering the report
    const report = renderPlanReport(plan)

    // Then: a warning names them
    expect(report).toContain('> [!WARNING]')
    expect(report).toContain('`demo-prod:prod/hello:MESSAGE`')
  })
})

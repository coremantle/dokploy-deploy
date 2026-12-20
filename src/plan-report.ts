import { Array, Option } from 'effect'

import type { DeploymentPlan } from '#deployment-planner.ts'
import type { DesiredDomain } from '#domains/desired-domains.ts'
import { hasDomainChanges, routeOf } from '#domains/domain-diff.ts'
import type { DokployDomain } from '#dokploy/dokploy-client.ts'

export function planMarker({
  environment,
  dokploy,
}: Pick<DeploymentPlan, 'environment' | 'dokploy'>): string {
  return `<!-- dokploy-deploy:plan:${environment}:${dokploy.composeId.replaceAll(/[^\w-]/gu, '')} -->`
}

function cell(text: string): string {
  return `\`${text
    .replaceAll('`', "'")
    .replaceAll('|', '\\|')
    .replaceAll(/[\r\n]/gu, ' ')}\``
}

function domainCells(domain: DesiredDomain | DokployDomain): string {
  const url = `${domain.https ? 'https' : 'http'}://${routeOf(domain)}`
  const service = `${domain.serviceName ?? '?'}:${domain.port ?? '?'}`
  return `${cell(url)} | ${cell(service)}`
}

function headline(plan: DeploymentPlan): string {
  if (plan.unsupported.length > 0) return '`apply` would refuse this manifest.'
  return hasChanges(plan)
    ? '`apply` would make the changes below.'
    : '`apply` would change nothing.'
}

export function hasChanges({ changes }: DeploymentPlan): boolean {
  return changes.env.drift || hasDomainChanges(changes.domains)
}

function versionNote({ version }: DeploymentPlan) {
  return Option.match(version, {
    onNone: () => [],
    onSome: ({ key, value }) => [
      '',
      `${cell(key)} is set to ${cell(value)}, the short sha of the \`commit\` input — the commit \`apply\` deploys. The action writes this line itself; it is not a secret reference.`,
    ],
  })
}

function envSection(plan: DeploymentPlan) {
  return [...envChanges(plan), ...versionNote(plan)]
}

function envChanges({ changes: { env } }: DeploymentPlan) {
  const rows = [
    ...Array.map(env.added, (key) => `| add | ${cell(key)} |`),
    ...Array.map(env.changed, (key) => `| change | ${cell(key)} |`),
    ...Array.map(env.removed, (key) => `| remove | ${cell(key)} |`),
  ]
  if (!env.drift) return ['#### Environment', '', 'No change.']
  if (rows.length === 0) {
    return [
      '#### Environment',
      '',
      'Same keys and references; the block is rewritten to its canonical form.',
    ]
  }
  return ['#### Environment', '', '| Change | Key |', '| --- | --- |', ...rows]
}

function noDomainNote({ domains }: DeploymentPlan) {
  if (domains.length > 0) return []
  return [
    '',
    'The manifest declares no domain: the service has no public host, and `apply` deletes any domain the compose has in Dokploy.',
  ]
}

function domainsSection(plan: DeploymentPlan) {
  return [...domainChanges(plan), ...noDomainNote(plan)]
}

function domainChanges({ changes: { domains } }: DeploymentPlan) {
  const rows = [
    ...Array.map(
      domains.create,
      (domain) => `| create | ${domainCells(domain)} |`,
    ),
    ...Array.map(
      domains.update,
      ({ desired, fields }) =>
        `| update (${fields.join(', ')}) | ${domainCells(desired)} |`,
    ),
    ...Array.map(
      domains.delete,
      (domain) => `| delete | ${domainCells(domain)} |`,
    ),
  ]
  const unchanged =
    domains.unchanged.length === 0
      ? []
      : ['', `${domains.unchanged.length} domain(s) unchanged.`]
  if (rows.length === 0) return ['#### Domains', '', 'No change.', ...unchanged]
  return [
    '#### Domains',
    '',
    '| Change | Route | Service |',
    '| --- | --- | --- |',
    ...rows,
    ...unchanged,
  ]
}

function unsupportedSection({ unsupported }: DeploymentPlan) {
  if (unsupported.length === 0) return []
  return [
    '',
    `> [!WARNING]`,
    `> \`allowedMethods\` is set on ${Array.map(unsupported, cell).join(', ')}: Dokploy's domain API has no such setting, so \`apply\` will refuse this manifest.`,
  ]
}

function secretsNote({ secrets }: DeploymentPlan) {
  if (secrets.kind === 'infisical') return []
  const providers = Array.map(
    secrets.providers,
    ({ name, mount }) => `${cell(name)} (mount ${cell(mount)})`,
  ).join(', ')
  const checked = secrets.metadataChecked
    ? 'every path was also checked live in OpenBao metadata'
    : 'no `openbao-token`, so OpenBao metadata was not checked'
  return ['', `Secrets: OpenBao references through ${providers}; ${checked}.`]
}

function plainValuesNote({ plainKeys }: DeploymentPlan) {
  if (plainKeys.length === 0) return []
  return [
    '',
    `Plain values, written as the manifest's \`env\` gives them (not secrets): ${Array.map(plainKeys, cell).join(', ')}.`,
  ]
}

function unverifiedReferencesSection({
  unverifiedReferences,
  secrets,
}: DeploymentPlan) {
  if (unverifiedReferences.length === 0) return []
  const advice =
    secrets.kind === 'openbao' && secrets.metadataChecked
      ? 'Their paths are live in OpenBao metadata, but their fields are unchecked: a missing field fails the deploy.'
      : 'A missing one fails the deploy: check them, or pass an `openbao-token` to check their paths in OpenBao.'
  return [
    '',
    `> [!WARNING]`,
    `> Dokploy's listing of the provider stops at 200 entries, so these references could not be checked: ${Array.map(unverifiedReferences, cell).join(', ')}. ${advice}`,
  ]
}

function strayRouterHostsSection({ strayRouterHosts }: DeploymentPlan) {
  if (strayRouterHosts.length === 0) return []
  return [
    '',
    `> [!WARNING]`,
    `> The Traefik labels of the compose file route hosts that no environment of the manifest declares as a domain: ${Array.map(
      strayRouterHosts,
      ({ service, router, host }) =>
        `${cell(host)} (router ${cell(router)} of service ${cell(service)})`,
    ).join(
      ', ',
    )}. A router written for a renamed host no longer matches it, so its rule (an HTTP method allow-list, say) no longer applies: fix the host in the labels or in the manifest.`,
  ]
}

export function renderPlanReport(plan: DeploymentPlan): string {
  const { environment, dokploy } = plan
  return [
    planMarker(plan),
    `### Dokploy plan: \`${environment}\``,
    '',
    `Compose ${cell(dokploy.compose)} of project ${cell(dokploy.project)}, environment ${cell(dokploy.environment)}. ${headline(plan)}`,
    '',
    ...envSection(plan),
    ...secretsNote(plan),
    ...plainValuesNote(plan),
    '',
    ...domainsSection(plan),
    ...unsupportedSection(plan),
    ...unverifiedReferencesSection(plan),
    ...strayRouterHostsSection(plan),
    '',
  ].join('\n')
}

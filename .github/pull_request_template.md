## Summary

<!-- What changes and why? Link an issue if applicable. -->

## Scope and compatibility

<!-- Affected commands, platforms, components, migration, ownership and rollback. -->

## Security and privacy

<!-- Changes to trust boundaries, egress, model allowlists, permissions, secrets, or provider costs. If none, say so. -->

## Validation evidence

<!-- Record actual commands, results, OS/architecture and runtime versions. Mark mock, container and real-OS evidence separately. Do not attach raw logs or confidential data. -->

- [ ] `npm run check`
- [ ] `npm test`
- [ ] `npm run scan`
- [ ] `npm run scan:history`
- [ ] Relevant platform/integration tests, or reasons for skipping them

## Review checklist

- [ ] Change is scoped; docs and tests match actual behavior.
- [ ] Existing user configuration, native-only defaults and rollback are preserved, or the migration is documented.
- [ ] No secrets, private paths, recovery bundles or confidential content are included.
- [ ] Upstream pins and license notices are updated if dependencies changed; Actions remain SHA-pinned.
- [ ] No unsupported platform, privacy or provider availability claims are introduced.

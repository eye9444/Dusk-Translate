# Team Workflow rollout (PR #25)

Review these migrations in order before releasing the dependent frontend:

1. `202612100001_workflow_lead_stage_coverage.sql`: explicitly allow the assigned Lead to cover earlier stages.
2. `202612100002_workflow_multiple_stages.sql`: add multiple stage assignments and owner/Lead management. Only the assigned Lead can publish at the Lead stage.
3. `202612100003_reader_workflow_editions.sql`: capture the first complete preliminary translation for an active public link and substitute published revisions chapter by chapter. This backfills active links from their current project snapshots.

Vercel's branch preview does not apply these migrations. Reconcile the migration ledger first, then apply the three migrations to an authorised test database through the existing release process. Verify assignments after a Lead transfer, a handoff where the saved draft differs from the review revision, and existing public links before and after chapter publication. Include a link with no complete preliminary translation and verify excluded chapters stay excluded. Review the backfill's impact on existing links before authorising a production rollout.

Follow [Release workflow](RELEASE-WORKFLOW.md) for production coordination. A green preview and local tests are not evidence that migrations have been applied or verified on a hosted database.

---
name: tornaki-phase
description: Implement one numbered Tornaki delivery phase.
disable-model-invocation: true
argument-hint: "[phase number]"
---

Read CLAUDE.md, docs/README.md, docs/delivery/status.md and docs/delivery/handover.md. Resolve $ARGUMENTS to exactly one numbered brief in docs/delivery/phases/. Read that brief and its domain contracts. Check the working tree and previous acceptance evidence. Implement the current phase through its normal entry points and execute its acceptance checks. Record changes, observed test results, pending checks and next entry point. Stop at the requested phase boundary.

# Technical decisions

This folder records significant technical decisions and their rationale. Product and business rules do not belong here; they live in the [business flow](../product/business-flow.md).

## When to write a decision record

Write one when a choice affects several modules, is costly to reverse, or settles an item listed as unresolved in [0001](0001-technology-baseline.md#unresolved). Examples include an IaC tool, an ORM, a connection pooler or a mobile release toolchain. Library versions live in the lockfile; the decision record explains the choice, not the version.

## Format

Name files `NNNN-short-title.md`, numbered in order. Each record states:

- **Status**: proposed, accepted, superseded by NNNN, or rejected
- **Date** and **decider**
- **Context**: the requirement and the source section it serves
- **Decision**
- **Alternatives considered**
- **Evidence**: test, benchmark or quote that supports it, or "pending"
- **Consequences**: which docs, code and tests change

To change an accepted decision, write a new record that supersedes it and update the old record's status line. Don't rewrite the old record's reasoning.

## Index

| No. | Decision | Status |
|---|---|---|
| [0001](0001-technology-baseline.md) | Technology baseline and stage classification from the imported sources | Accepted (from the approved business flow) |

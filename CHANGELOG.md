# Changelog

All notable changes are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/); while at 0.x, a minor version may break things.

## [Unreleased]

## [0.5.1] - 2026-12-22

- **Letters like æ, ø and é stay whole in long answers from the agent.** One split between two pieces of
  the answer could turn into `�`.
- **An answer without JSON is asked for once more**, like one that doesn't fit, instead of failing the sync.
- **An agent that takes too long is stopped on time**, also when it has started a program of its own.

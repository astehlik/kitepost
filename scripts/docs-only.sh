#!/bin/sh
# Succeeds when the commits from $1 to $2 change only files that no build or test reads.
set -eu
changed=$(git diff --name-only "$1" "$2" -- . ':(exclude)docs' ':(exclude,glob)*.md' ':(exclude)LICENSE')
test -z "$changed"

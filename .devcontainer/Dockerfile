# The environment the repository is worked on in: a laptop's dev container, and the image an
# agent's sandbox is made from. Everything is installed by scripts/setup.sh, as on any machine,
# so this file only gives it a Linux with Node and a C toolchain.
#
#   docker build -f .devcontainer/Dockerfile -t usual-office-dev .
#
# Built from the repository, the image has it at /workspace, its git history included, with its
# dependencies installed and the engine built: a sandbox made from it fetches and starts work.
FROM node:26-bookworm

RUN apt-get update \
  && apt-get install --yes --no-install-recommends build-essential ca-certificates curl git \
  && rm -rf /var/lib/apt/lists/*

ENV RUSTUP_HOME=/usr/local/rustup \
  CARGO_HOME=/usr/local/cargo \
  PATH=/usr/local/cargo/bin:$PATH

WORKDIR /workspace
COPY . .
RUN scripts/setup.sh

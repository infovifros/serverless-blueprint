# AWS Emulator (https://github.com/aws/aws-emulator): AWS's own local emulator of the AWS APIs.
# AWS publishes packages, not an image, so the image is built here from the official package.
# `docker compose` builds it for the architecture of the machine (Apple silicon, x86_64, CI runners).
FROM public.ecr.aws/amazonlinux/amazonlinux:2023-minimal

# Set by Docker BuildKit: "arm64" or "amd64".
ARG TARGETARCH
# "LTS/latest" follows the current long-term-support build. Pin a version here to freeze it.
ARG EMULATOR_CHANNEL=LTS/latest

RUN PACKAGE_ARCH="$([ "$TARGETARCH" = "arm64" ] && echo aarch64 || echo x86_64)" \
    && curl -fsSL -o /tmp/aws-emulator.rpm \
       "https://downloads.aws.com/aws-emulator/packages/aws-emulator/${EMULATOR_CHANNEL}/aws-emulator-${PACKAGE_ARCH}.rpm" \
    && rpm -i /tmp/aws-emulator.rpm \
    && rm /tmp/aws-emulator.rpm \
    && mkdir -p /home/emulator/.aws/emulator \
    && chown -R 1000 /home/emulator

USER 1000
ENV HOME=/home/emulator EMULATOR_BIND_ADDRESS=0.0.0.0

ENTRYPOINT ["aws-emulator"]

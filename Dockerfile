FROM debian:trixie-slim AS android
RUN apt-get update && apt-get install -y --no-install-recommends openjdk-21-jdk-headless curl unzip ca-certificates fontconfig libfreetype6 && rm -rf /var/lib/apt/lists/*
ENV ANDROID_HOME=/sdk
RUN curl -fsSL -o /t.zip https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip && mkdir -p /sdk/cmdline-tools && unzip -q /t.zip -d /sdk/cmdline-tools && mv /sdk/cmdline-tools/cmdline-tools /sdk/cmdline-tools/latest \
 && curl -fsSL -o /g.zip https://services.gradle.org/distributions/gradle-8.13-bin.zip && unzip -q /g.zip -d /opt && rm /t.zip /g.zip \
 && (yes | /sdk/cmdline-tools/latest/bin/sdkmanager --licenses >/dev/null || true) && /sdk/cmdline-tools/latest/bin/sdkmanager "platforms;android-36" "build-tools;35.0.0" >/dev/null
COPY android /src
WORKDIR /src
RUN /opt/gradle-8.13/bin/gradle --no-daemon -q testReleaseUnitTest assembleRelease && cp app/build/outputs/apk/release/*unsigned.apk /unsigned.apk && cp app/build/widget.png /widget.png && cp /sdk/build-tools/35.0.0/lib/apksigner.jar /

FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends default-jre-headless && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY server server
COPY public public
RUN node --test server/classify.test.js server/limit.test.js
COPY --from=android /unsigned.apk /widget.png /apksigner.jar ./
CMD ["node","server/index.js"]

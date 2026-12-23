# Build the jar first: npm run engine:build. Map data is mounted, never baked in.
FROM eclipse-temurin:21-jre
WORKDIR /app/engine
COPY engine/target/lib target/lib
COPY engine/target/seen-route-engine.jar target/
COPY engine/run.sh ./
COPY engine/config config
COPY engine/custom_models custom_models
RUN useradd -r -u 10001 seen && chmod 755 run.sh
USER seen
ENV SEEN_ENGINE_HOST=0.0.0.0 SEEN_JAVA_OPTS="-Xmx5g -XX:+ExitOnOutOfMemoryError"
EXPOSE 8989
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s CMD bash -c 'exec 3<>/dev/tcp/127.0.0.1/8989; printf "GET /health HTTP/1.0\r\n\r\n" >&3; head -1 <&3 | grep -q 200'
ENTRYPOINT ["./run.sh"]
CMD ["ksa"]

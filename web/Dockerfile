FROM nginx:1.27-alpine

COPY web/index.html web/styles.css web/favicon.svg /usr/share/nginx/html/
COPY web/src /usr/share/nginx/html/src/
COPY src/meshmedia_lab /usr/share/nginx/html/src/meshmedia_lab/

EXPOSE 80

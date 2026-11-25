FROM nginx:stable-alpine
COPY infra/nginx.test.conf /etc/nginx/conf.d/default.conf
COPY dist/ /usr/share/nginx/html/

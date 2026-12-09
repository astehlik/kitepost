FROM nginxinc/nginx-unprivileged:1.31-alpine
ENV APP_URL=../app/ IMPRINT_URL= PRIVACY_URL= IMPRINT_ADDRESS=
COPY docker/site/default.conf.template /etc/nginx/templates/default.conf.template
COPY site/ /usr/share/nginx/html/
EXPOSE 8080

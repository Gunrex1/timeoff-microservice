## Time-Off Microservice (NestJS + SQLite)

Implements a time-off request lifecycle with defensive syncing to an HCM (source of truth).

- **TRD**: see `TRD.md`
- **Persistence**: SQLite via TypeORM (`sql.js` driver)
- **Tests**: Jest unit + e2e (e2e spins up a mock HCM server)

### Project setup

```bash
npm install
```

### Run the service

```bash
npm run start:dev
```

Environment variables:
- `HCM_BASE_URL` (default: `http://localhost:4001`)
- `DB_LOCATION` (default: `./data/timeoff.sqlite`)

### Run tests + coverage

```bash
# unit
npm run test

# e2e
npm run test:e2e

# unit coverage (writes ./coverage)
npm run test:cov

# e2e coverage (writes ./coverage-e2e)
npm run test:cov:e2e
```

### API quick reference

- `GET /balances/:employeeId/:locationId`
- `POST /requests`
- `GET /requests/:id`
- `GET /requests?employeeId=&locationId=`
- `POST /requests/:id/approve`
- `POST /requests/:id/deny`
- `POST /requests/:id/cancel`
- `POST /sync/hcm/batch`

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).

import { Module } from '@nestjs/common';
import { CoreModule, env, OutboxRelay, RabbitService } from '@fb/common';
import { PrismaService } from './prisma.service';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { UsersController } from './users/users.controller';
import { AdminUsersController } from './users/admin-users.controller';
import { AdminSeeder } from './seed';

@Module({
  imports: [CoreModule.forRoot('auth-service')],
  controllers: [AuthController, UsersController, AdminUsersController],
  providers: [
    PrismaService,
    AuthService,
    AdminSeeder,
    { provide: RabbitService, useFactory: () => new RabbitService('auth', env('RABBITMQ_URL')) },
    { provide: OutboxRelay, useFactory: (p: PrismaService, r: RabbitService) => new OutboxRelay(p, r), inject: [PrismaService, RabbitService] },
  ],
})
export class AppModule {}

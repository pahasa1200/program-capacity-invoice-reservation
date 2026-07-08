import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';

/**
 * Minimal static bearer-token guard applied globally. The expected token comes
 * from the API_AUTH_TOKEN env var. This is deliberately simple — in production
 * swap this for real JWT/OAuth2 validation (verify signature, expiry, scopes).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const header = request.headers['authorization'];

    if (!header || Array.isArray(header)) {
      throw new UnauthorizedException('Missing Authorization header');
    }

    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) {
      throw new UnauthorizedException('Expected "Bearer <token>"');
    }

    const expected = this.config.get<string>('authToken');
    if (!expected || token !== expected) {
      throw new UnauthorizedException('Invalid token');
    }

    return true;
  }
}

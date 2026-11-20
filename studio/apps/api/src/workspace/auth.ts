import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Injectable,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { IncomingMessage } from 'node:http';
import { Storage } from './storage';
import type { Session } from './storage';

const derive = promisify(scrypt);
const lifetime = 60 * 60 * 24 * 7;
const cookieName = 'pharmacraft_session';
type CookieResponse = { setHeader(key: string, value: string): void };
type Credentials = { email?: unknown; password?: unknown };
type PublicUser = { id: string; email: string };
const digest = (token: string) => createHash('sha256').update(token).digest('hex');

function tokenFrom(request: IncomingMessage) {
  return (
    request.headers.cookie
      ?.split(';')
      .map((p) => p.trim())
      .find((p) => p.startsWith(cookieName + '='))
      ?.slice(cookieName.length + 1) || ''
  );
}

function credentials(input: Credentials, register: boolean) {
  const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : '';
  const password = typeof input?.password === 'string' ? input.password : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new BadRequestException('Enter a valid email address.');
  if (!password || password.length > 256 || (register && password.length < 8))
    throw new BadRequestException('Use a password between 8 and 256 characters.');
  return { email, password };
}
function setCookie(res: CookieResponse, value: string, age: number) {
  const secure = process.env.COOKIE_SECURE === 'true' ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    cookieName + '=' + value + '; Path=/api; HttpOnly; SameSite=Strict; Max-Age=' + age + secure,
  );
}

@Injectable()
export class AuthService {
  constructor(private readonly db: Storage) {}

  async me(request: IncomingMessage): Promise<PublicUser | null> {
    const token = tokenFrom(request);
    if (!/^[a-f0-9]{64}$/.test(token)) return null;
    return this.db.transaction(async (s) => {
      const [row] = await s.all(
        'SELECT u.id,u.email FROM app_user u JOIN app_session t ON t.user_id=u.id WHERE t.token_digest=? AND t.expires_at>?',
        [digest(token), Date.now()],
      );
      return row ? { id: row.id, email: row.email } : null;
    });
  }
  async require(request: IncomingMessage) {
    const user = await this.me(request);
    if (!user) throw new UnauthorizedException('Sign in to access your projects.');
    return user;
  }
  private async session(s: Session, user: PublicUser) {
    const token = randomBytes(32).toString('hex');
    await s.all('DELETE FROM app_session WHERE expires_at<=?', [Date.now()]);
    await s.all('INSERT INTO app_session(token_digest,user_id,expires_at) VALUES(?,?,?)', [
      digest(token),
      user.id,
      Date.now() + lifetime * 1000,
    ]);
    return { user, token };
  }
  async register(input: Credentials) {
    const { email, password } = credentials(input, true);
    const salt = randomBytes(16).toString('hex');
    const key = (await derive(password, salt, 64)) as Buffer;
    const user = { id: randomUUID(), email };
    return this.db.transaction(async (s) => {
      await s.all('INSERT INTO app_user(id,email,secret) VALUES(?,?,?) ON CONFLICT(email) DO NOTHING', [
        user.id,
        email,
        salt + ':' + key.toString('hex'),
      ]);
      const [saved] = await s.all('SELECT id FROM app_user WHERE email=?', [email]);
      if (saved.id !== user.id) throw new ConflictException('This email is already registered.');
      return this.session(s, user);
    });
  }
  async login(input: Credentials) {
    const { email, password } = credentials(input, false);
    const [row] = await this.db.transaction((s) =>
      s.all('SELECT id,email,secret FROM app_user WHERE email=?', [email]),
    );
    const [salt, hashed] = (row?.secret || '54ec761271944df7888afbdc10ca9b21:' + '0'.repeat(128)).split(
      ':',
    );
    const key = (await derive(password, salt, 64)) as Buffer;
    if (!timingSafeEqual(Buffer.from(hashed, 'hex'), key) || !row)
      throw new UnauthorizedException('Incorrect email or password.');
    return this.db.transaction((s) => this.session(s, { id: row.id, email: row.email }));
  }
  async logout(request: IncomingMessage) {
    const token = tokenFrom(request);
    if (token)
      await this.db.transaction((s) =>
        s.all('DELETE FROM app_session WHERE token_digest=?', [digest(token)]),
      );
  }
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}
  @Get('me') async me(@Req() request: IncomingMessage) {
    return { user: await this.auth.me(request) };
  }
  @Post('register') async register(
    @Body() input: Credentials,
    @Res({ passthrough: true }) response: CookieResponse,
  ) {
    const { user, token } = await this.auth.register(input);
    setCookie(response, token, lifetime);
    return { user };
  }
  @Post('login') @HttpCode(200) async login(
    @Body() input: Credentials,
    @Res({ passthrough: true }) response: CookieResponse,
  ) {
    const { user, token } = await this.auth.login(input);
    setCookie(response, token, lifetime);
    return { user };
  }
  @Post('logout') @HttpCode(200) async logout(
    @Req() request: IncomingMessage,
    @Res({ passthrough: true }) response: CookieResponse,
  ) {
    await this.auth.logout(request);
    setCookie(response, '', 0);
    return { ok: true };
  }
}

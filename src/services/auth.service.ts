import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import jwt, { SignOptions } from 'jsonwebtoken';
import { config } from '../config/env';
import { isPrismaUniqueConstraintError } from '../config/prisma';
import { apiKeyRepository, PublicApiKey } from '../repositories/apiKey.repository';
import { userRepository } from '../repositories/user.repository';
import { AuthenticatedContext } from '../types';
import { generateApiKey, hashApiKey } from '../utils/crypto';
import { ConflictError, NotFoundError, UnauthorizedError } from '../utils/errors';
import { LoginInput, RegisterInput } from '../validators/auth.validator';

const BCRYPT_SALT_ROUNDS = 10;
// Pre-computed dummy hash for constant-time comparison when user does not exist
const DUMMY_PASSWORD_HASH = '$2a$10$CwTycUXWue0Thq9StjUM0uJ8M4G6sR8sA2rB4N8cF7t/6D7bQ1p9K';

interface JwtTokenPayload {
  sub: string;
  email: string;
}

function formatPublicUser(user: { id: string; email: string; name: string; createdAt: Date }) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    created_at: user.createdAt,
  };
}

function formatApiKey(apiKey: PublicApiKey) {
  return {
    id: apiKey.id,
    name: apiKey.name,
    key_prefix: apiKey.keyPrefix,
    last_used_at: apiKey.lastUsedAt,
    revoked_at: apiKey.revokedAt,
    created_at: apiKey.createdAt,
  };
}

function issueJwtToken(user: { id: string; email: string }): string {
  const options: SignOptions = {
    expiresIn: config.jwtExpiresIn as SignOptions['expiresIn'],
  };
  return jwt.sign({ sub: user.id, email: user.email }, config.jwtSecret, options);
}

export const authService = {
  async register(input: RegisterInput) {
    const passwordHash = await bcrypt.hash(input.password, BCRYPT_SALT_ROUNDS);

    try {
      const user = await userRepository.create({
        email: input.email,
        name: input.name,
        passwordHash,
      });

      const accessToken = issueJwtToken(user);
      return {
        user: formatPublicUser(user),
        access_token: accessToken,
      };
    } catch (error) {
      if (isPrismaUniqueConstraintError(error, 'email')) {
        throw new ConflictError('An account with this email already exists', 'EMAIL_ALREADY_EXISTS');
      }
      throw error;
    }
  },

  async login(input: LoginInput) {
    const user = await userRepository.findByEmail(input.email);
    const hashToCompare = user ? user.passwordHash : DUMMY_PASSWORD_HASH;
    const passwordMatches = await bcrypt.compare(input.password, hashToCompare);

    if (!user || !passwordMatches) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const accessToken = issueJwtToken(user);
    return {
      user: formatPublicUser(user),
      access_token: accessToken,
    };
  },

  async getProfile(userId: string) {
    const user = await userRepository.findById(userId);
    if (!user) {
      throw new NotFoundError('User not found');
    }
    return formatPublicUser(user);
  },

  async createApiKey(userId: string, name: string) {
    const generated = generateApiKey();
    const record = await apiKeyRepository.create({
      userId,
      name,
      keyPrefix: generated.keyPrefix,
      keyHash: generated.keyHash,
    });

    return {
      api_key: formatApiKey(record),
      key: generated.rawKey,
    };
  },

  async listApiKeys(userId: string) {
    const keys = await apiKeyRepository.listByUserId(userId);
    return keys.map(formatApiKey);
  },

  async revokeApiKey(userId: string, keyId: string) {
    const revoked = await apiKeyRepository.revokeByIdAndUserId(keyId, userId);
    if (!revoked) {
      throw new NotFoundError('API key not found');
    }
    return formatApiKey(revoked);
  },

  async authenticateJwt(token: string): Promise<AuthenticatedContext> {
    let decoded: JwtTokenPayload;
    try {
      const verified = jwt.verify(token, config.jwtSecret);
      if (typeof verified === 'string' || !verified.sub) {
        throw new UnauthorizedError('Invalid authentication token');
      }
      decoded = verified as JwtTokenPayload;
    } catch {
      throw new UnauthorizedError('Invalid or expired authentication token');
    }

    const user = await userRepository.findById(decoded.sub);
    if (!user) {
      throw new UnauthorizedError('Authenticated user no longer exists');
    }

    return {
      userId: user.id,
      email: user.email,
      authMethod: 'jwt',
    };
  },

  async authenticateApiKey(rawKey: string): Promise<AuthenticatedContext> {
    if (!rawKey || rawKey.length < 20) {
      throw new UnauthorizedError('Invalid API key');
    }

    const keyHash = hashApiKey(rawKey);
    const activeKey = await apiKeyRepository.findActiveByHash(keyHash);
    if (!activeKey) {
      throw new UnauthorizedError('Invalid or revoked API key');
    }

    // Best-effort timestamp update; do not block or fail request on non-critical audit timestamp
    void apiKeyRepository.touchLastUsed(activeKey.id).catch(() => undefined);

    return {
      userId: activeKey.user.id,
      email: activeKey.user.email,
      authMethod: 'api_key',
      apiKeyId: activeKey.id,
    };
  },

  // Helper exposed for unit checks / constant-time validation
  constantTimeHashEquals(a: string, b: string): boolean {
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  },
};

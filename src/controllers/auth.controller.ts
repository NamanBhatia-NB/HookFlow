import { Request, Response } from 'express';
import { getAuthContext } from '../middleware/auth.middleware';
import { authService } from '../services/auth.service';
import { CreateApiKeyInput, LoginInput, RegisterInput } from '../validators/auth.validator';

export const authController = {
  async register(req: Request, res: Response): Promise<void> {
    const result = await authService.register(req.body as RegisterInput);
    res.status(201).json(result);
  },

  async login(req: Request, res: Response): Promise<void> {
    const result = await authService.login(req.body as LoginInput);
    res.status(200).json(result);
  },

  async me(req: Request, res: Response): Promise<void> {
    const auth = getAuthContext(req);
    const user = await authService.getProfile(auth.userId);
    res.status(200).json({ user, auth_method: auth.authMethod });
  },

  async createApiKey(req: Request, res: Response): Promise<void> {
    const auth = getAuthContext(req);
    const { name } = req.body as CreateApiKeyInput;
    const result = await authService.createApiKey(auth.userId, name);
    res.status(201).json({
      ...result,
      notice: 'Store this API key securely now. It will not be shown again.',
    });
  },

  async listApiKeys(req: Request, res: Response): Promise<void> {
    const auth = getAuthContext(req);
    const keys = await authService.listApiKeys(auth.userId);
    res.status(200).json({ data: keys });
  },

  async revokeApiKey(req: Request, res: Response): Promise<void> {
    const auth = getAuthContext(req);
    const { id } = req.params as { id: string };
    const revoked = await authService.revokeApiKey(auth.userId, id);
    res.status(200).json({ api_key: revoked });
  },
};

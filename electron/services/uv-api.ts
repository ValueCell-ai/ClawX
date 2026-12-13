import type { CompleteHostServiceRegistry } from '../main/ipc/host-contract';
import { ensureManagedPython, getPythonSetupStatus } from '../utils/uv-setup';

export function createUvApi(): CompleteHostServiceRegistry['uv'] {
  return {
    status: getPythonSetupStatus,
    installAll: ensureManagedPython,
  };
}

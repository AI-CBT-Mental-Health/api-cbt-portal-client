import { describe, expect, it, vi } from 'vitest';
import { QuizService } from '../../src/modules/quiz/application/QuizService.js';

describe('quiz submission deadline', () => {
  it('rejects an expired assignment before grading or writing an attempt', async () => {
    const service = Object.create(QuizService.prototype) as QuizService;
    const findQuiz = vi.fn();
    Object.defineProperties(service, {
      findAssignment: {
        value: vi.fn().mockResolvedValue({
          id: 'a1',
          clientId: 'c1',
          quizId: 'q1',
          dueDate: '2000-01-01T00:00:00Z',
          allowLateSubmission: false,
        }),
      },
      findQuiz: { value: findQuiz },
    });
    await expect(
      service.submit({
        assignmentId: 'a1',
        answers: {},
        startedAt: null,
        actor: { id: 'c1', role: 'client' },
      }),
    ).rejects.toThrow('không cho phép nộp trễ');
    expect(findQuiz).not.toHaveBeenCalled();
  });
  it('continues grading after the deadline when late submission is allowed', async () => {
    const service = Object.create(QuizService.prototype) as QuizService;
    const findQuiz = vi.fn().mockRejectedValue(new Error('grading reached'));
    Object.defineProperties(service, {
      findAssignment: {
        value: vi.fn().mockResolvedValue({
          id: 'a1',
          clientId: 'c1',
          quizId: 'q1',
          dueDate: '2000-01-01T00:00:00Z',
          allowLateSubmission: true,
        }),
      },
      findQuiz: { value: findQuiz },
    });
    await expect(
      service.submit({
        assignmentId: 'a1',
        answers: {},
        startedAt: null,
        actor: { id: 'c1', role: 'client' },
      }),
    ).rejects.toThrow('grading reached');
    expect(findQuiz).toHaveBeenCalledWith('q1');
  });
});
